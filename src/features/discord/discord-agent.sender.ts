import { Injectable, Logger } from '@nestjs/common';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  type Webhook,
} from 'discord.js';
import type { ChannelSender, Delivery, DeliveryError } from '../../core/registry/channel.registry';
import { err, ok, type Result } from '../../core/shared/result';
import { approvalCustomId, DISCORD_AGENT_CHANNEL } from './discord.core';
import { DiscordGateway, toDeliveryError } from './discord.gateway';

export const AGENT_WEBHOOK_NAME = 'always-on-agent';

@Injectable()
export class DiscordAgentSender implements ChannelSender {
  readonly channel = DISCORD_AGENT_CHANNEL;
  private readonly logger = new Logger(DiscordAgentSender.name);
  private readonly webhooks = new Map<string, Webhook>();

  constructor(private readonly gateway: DiscordGateway) {}

  async send(delivery: Delivery): Promise<Result<void, DeliveryError>> {
    return this.post(delivery, []);
  }

  async sendApprovalRequest(delivery: Delivery, approvalId: string): Promise<Result<void, DeliveryError>> {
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
    return this.post(delivery, [row]);
  }

  private async post(
    delivery: Delivery,
    components: ReadonlyArray<ActionRowBuilder<ButtonBuilder>>,
  ): Promise<Result<void, DeliveryError>> {
    const webhook = await this.webhookFor(delivery.address);
    if (!webhook.ok) {
      return webhook;
    }
    try {
      const identity = delivery.identity;
      await webhook.value.send({
        content: delivery.text,
        components: [...components],
        allowedMentions: { parse: [] },
        ...(identity === null ? {} : { username: identity.name }),
        ...(identity?.avatarUrl == null ? {} : { avatarURL: identity.avatarUrl }),
      });
      return ok(undefined);
    } catch (error: unknown) {
      this.webhooks.delete(delivery.address);
      return toDeliveryError(error);
    }
  }

  private async webhookFor(channelId: string): Promise<Result<Webhook, DeliveryError>> {
    const cached = this.webhooks.get(channelId);
    if (cached !== undefined) {
      return ok(cached);
    }
    try {
      const channel = await this.gateway.client.channels.fetch(channelId);
      if (channel === null || channel.type !== ChannelType.GuildText) {
        return err({ kind: 'permanent', reason: `channel ${channelId} does not accept webhooks` });
      }
      const existing = (await channel.fetchWebhooks()).find(
        (hook) => hook.name === AGENT_WEBHOOK_NAME && hook.owner?.id === this.gateway.client.user?.id,
      );
      const webhook = existing ?? (await channel.createWebhook({ name: AGENT_WEBHOOK_NAME }));
      this.webhooks.set(channelId, webhook);
      this.logger.log(`agent webhook ${existing ? 'reused' : 'created'} channel=${channelId}`);
      return ok(webhook);
    } catch (error: unknown) {
      return toDeliveryError(error);
    }
  }
}
