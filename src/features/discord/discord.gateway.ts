import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  DiscordAPIError,
  Events,
  GatewayIntentBits,
  MessageFlags,
  Partials,
  type ButtonInteraction,
  type Message,
} from 'discord.js';
import { InboxService } from '../../core/inbox/inbox.service';
import type { ChannelSender, Delivery, DeliveryError } from '../../core/outbox/outbox.types';
import { assertNever } from '../../core/shared/assert-never';
import { err, ok, type Result } from '../../core/shared/result';
import {
  approvalCustomId,
  classifyApproval,
  classifyMessage,
  DISCORD_CHANNEL,
  incomingDecisionFor,
  incomingMessageFor,
  isPermanentDiscordError,
  OWNER_DM_ADDRESS,
  parseDiscordConfig,
  type DiscordMessageSnapshot,
} from './discord.core';
import type { ApprovalId } from '../../core/shared/ids';

const snapshotOf = (message: Message, botId: string): DiscordMessageSnapshot => ({
  messageId: message.id,
  channelId: message.channelId,
  authorId: message.author.id,
  authorIsBot: message.author.bot,
  isDirectMessage: message.channel.type === ChannelType.DM,
  mentionsBot: message.mentions.users.has(botId),
  botRoleIds: message.mentions.roles.filter((role) => role.tags?.botId === botId).map((role) => role.id),
  content: message.content,
});

@Injectable()
export class DiscordGateway implements ChannelSender, OnApplicationShutdown {
  readonly channel = DISCORD_CHANNEL;
  private readonly logger = new Logger(DiscordGateway.name);
  private readonly config = parseDiscordConfig(process.env);
  readonly client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages, GatewayIntentBits.GuildMessages],
    partials: [Partials.Channel],
  });

  constructor(private readonly inbox: InboxService) {}

  get enabled(): boolean {
    return this.config.token !== null && this.config.ownerId !== null;
  }

  async connect(): Promise<void> {
    const { token, ownerId } = this.config;
    if (token === null || ownerId === null) {
      this.logger.warn('discord disabled: DISCORD_BOT_TOKEN or DISCORD_OWNER_ID missing');
      return;
    }
    this.client.once(Events.ClientReady, (ready) => {
      this.logger.log(`discord connected as ${ready.user.tag}`);
    });
    this.client.on(Events.MessageCreate, (message) => {
      void this.onMessage(message, ownerId);
    });
    this.client.on(Events.InteractionCreate, (interaction) => {
      if (interaction.isButton()) {
        void this.onButton(interaction, ownerId);
      }
    });
    await this.client.login(token);
  }

  async send(delivery: Delivery): Promise<Result<void, DeliveryError>> {
    return this.deliver(delivery, { content: delivery.text });
  }

  async sendApprovalRequest(delivery: Delivery, approvalId: ApprovalId): Promise<Result<void, DeliveryError>> {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(approvalCustomId(approvalId, 'approved'))
        .setLabel('Aprovar')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(approvalCustomId(approvalId, 'rejected'))
        .setLabel('Rejeitar')
        .setStyle(ButtonStyle.Danger),
    );
    return this.deliver(delivery, { content: delivery.text, components: [row] });
  }

  private async deliver(
    delivery: Delivery,
    message: Readonly<{ content: string; components?: ReadonlyArray<ActionRowBuilder<ButtonBuilder>> }>,
  ): Promise<Result<void, DeliveryError>> {
    const prefix = delivery.identity === null ? '' : `**${delivery.identity.name}**: `;
    try {
      const channel =
        delivery.address === OWNER_DM_ADDRESS && this.config.ownerId !== null
          ? await (await this.client.users.fetch(this.config.ownerId)).createDM()
          : await this.client.channels.fetch(delivery.address);
      if (!channel?.isSendable()) {
        return err({ kind: 'permanent', reason: `channel ${delivery.address} is not sendable` });
      }
      await channel.send({
        content: `${prefix}${message.content}`,
        components: [...(message.components ?? [])],
        allowedMentions: { parse: [] },
        nonce: delivery.idempotencyKey,
        enforceNonce: true,
      });
      return ok(undefined);
    } catch (error: unknown) {
      return toDeliveryError(error);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.destroy();
  }

  private async onButton(interaction: ButtonInteraction, ownerId: string): Promise<void> {
    const snapshot = {
      interactionId: interaction.id,
      customId: interaction.customId,
      userId: interaction.user.id,
      channelId: interaction.channelId,
      isDirectMessage: interaction.channel?.type === ChannelType.DM,
    };
    const button = classifyApproval(snapshot, ownerId);
    if (!button.ok) {
      if (button.error.kind === 'notOwner') {
        await interaction.reply({ content: 'Só o dono do agente pode decidir.', flags: MessageFlags.Ephemeral });
      }
      return;
    }
    try {
      await interaction.deferUpdate();
      const outcome = await this.inbox.recordApprovalDecision(incomingDecisionFor(snapshot, button.value));
      if (outcome.kind === 'unknownApproval') {
        await interaction.followUp({
          content: 'Esse pedido de aprovação não existe mais.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await interaction.editReply({
        content: `${interaction.message.content}\n\n⏳ Decisão recebida: ${button.value.verdict === 'approved' ? 'aprovar' : 'rejeitar'}`,
        components: [],
      });
    } catch (error: unknown) {
      this.logger.error(`approval click failed interaction=${interaction.id}`, error instanceof Error ? error.stack : error);
    }
  }

  private async onMessage(message: Message, ownerId: string): Promise<void> {
    const botId = this.client.user?.id;
    if (botId === undefined) {
      return;
    }
    const addressed = classifyMessage(snapshotOf(message, botId), ownerId, botId);
    if (!addressed.ok) {
      this.logger.debug(`discord message ignored id=${message.id} reason=${addressed.error.kind}`);
      return;
    }
    try {
      const outcome = await this.inbox.ingestMessage(incomingMessageFor(addressed.value, this.config.defaultAgentSlug));
      switch (outcome.kind) {
        case 'noOrg':
          this.logger.error('discord message dropped: no org seeded. Run npm run seed.');
          return;
        case 'noAgent':
          this.logger.warn(`discord message ignored id=${message.id} reason=${outcome.kind}`);
          return;
        case 'enqueued':
        case 'duplicate':
          if (!outcome.personLinked) {
            this.logger.warn(
              `discord person not linked id=${message.id}: falling back to the derived person id. Run npm run seed.`,
            );
          }
          this.logger.log(`discord routed id=${message.id} agent=${outcome.agent.slug} reason=${outcome.reason}`);
          return;
        default:
          assertNever(outcome);
      }
    } catch (error: unknown) {
      this.logger.error(`discord enqueue failed message=${message.id}`, error instanceof Error ? error.stack : error);
    }
  }
}

export const toDeliveryError = <T>(error: unknown): Result<T, DeliveryError> => {
  if (error instanceof DiscordAPIError) {
    return err({
      kind: isPermanentDiscordError(error.code) ? 'permanent' : 'transient',
      reason: `${String(error.code)} ${error.message}`,
    });
  }
  return err({ kind: 'transient', reason: error instanceof Error ? error.message : String(error) });
};
