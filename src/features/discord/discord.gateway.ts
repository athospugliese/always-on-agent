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
import type { ChannelSender, DeliveryError } from '../../core/registry/channel.registry';
import { err, ok, type Result } from '../../core/shared/result';
import {
  DISCORD_CHANNEL,
  approvalCustomId,
  OWNER_DM_ADDRESS,
  isPermanentDiscordError,
  parseDiscordConfig,
  toApprovalEvent,
  toMessageEvent,
  type DiscordMessageSnapshot,
} from './discord.core';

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
  private readonly client = new Client({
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

  async send(address: string, text: string, idempotencyKey: string): Promise<Result<void, DeliveryError>> {
    return this.deliver(address, idempotencyKey, { content: text });
  }

  async sendApprovalRequest(
    address: string,
    text: string,
    approvalId: string,
    idempotencyKey: string,
  ): Promise<Result<void, DeliveryError>> {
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
    return this.deliver(address, idempotencyKey, { content: text, components: [row] });
  }

  private async deliver(
    address: string,
    idempotencyKey: string,
    message: Readonly<{ content: string; components?: ReadonlyArray<ActionRowBuilder<ButtonBuilder>> }>,
  ): Promise<Result<void, DeliveryError>> {
    try {
      const channel =
        address === OWNER_DM_ADDRESS && this.config.ownerId !== null
          ? await (await this.client.users.fetch(this.config.ownerId)).createDM()
          : await this.client.channels.fetch(address);
      if (!channel?.isSendable()) {
        return err({ kind: 'permanent', reason: `channel ${address} is not sendable` });
      }
      await channel.send({
        content: message.content,
        components: [...(message.components ?? [])],
        allowedMentions: { parse: [] },
        nonce: idempotencyKey,
        enforceNonce: true,
      });
      return ok(undefined);
    } catch (error: unknown) {
      if (error instanceof DiscordAPIError) {
        return err({
          kind: isPermanentDiscordError(error.code) ? 'permanent' : 'transient',
          reason: `${String(error.code)} ${error.message}`,
        });
      }
      return err({ kind: 'transient', reason: error instanceof Error ? error.message : String(error) });
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.destroy();
  }

  private async onButton(interaction: ButtonInteraction, ownerId: string): Promise<void> {
    const event = toApprovalEvent(
      {
        interactionId: interaction.id,
        customId: interaction.customId,
        userId: interaction.user.id,
        channelId: interaction.channelId,
      },
      ownerId,
    );
    if (!event.ok) {
      if (event.error.kind === 'notOwner') {
        await interaction.reply({ content: 'Só o dono do agente pode decidir.', flags: MessageFlags.Ephemeral });
      }
      return;
    }
    try {
      await interaction.deferUpdate();
      await this.inbox.enqueue(event.value.event);
      await interaction.editReply({
        content: `${interaction.message.content}\n\n⏳ Decisão recebida: ${event.value.verdict === 'approved' ? 'aprovar' : 'rejeitar'}`,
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
    const event = toMessageEvent(snapshotOf(message, botId), ownerId, botId);
    if (!event.ok) {
      this.logger.debug(`discord message ignored id=${message.id} reason=${event.error.kind}`);
      return;
    }
    try {
      await this.inbox.enqueue(event.value);
    } catch (error: unknown) {
      this.logger.error(`discord enqueue failed message=${message.id}`, error instanceof Error ? error.stack : error);
    }
  }
}
