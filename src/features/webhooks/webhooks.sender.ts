import { Injectable } from '@nestjs/common';
import type { ChannelSender, Delivery, DeliveryError } from '../../core/registry/channel.registry';
import { err, ok, type Result } from '../../core/shared/result';
import { classifyWebhookStatus, WEBHOOK_CHANNEL, type WebhookConfig } from './webhooks.core';

const TIMEOUT_MS = 10_000;

@Injectable()
export class WebhookSender implements ChannelSender {
  readonly channel = WEBHOOK_CHANNEL;
  private config: WebhookConfig = new Map();

  configure(config: WebhookConfig): void {
    this.config = config;
  }

  names(): ReadonlyArray<string> {
    return [...this.config.keys()];
  }

  async send({ address, text }: Delivery): Promise<Result<void, DeliveryError>> {
    const url = this.config.get(address);
    if (url === undefined) {
      return err({ kind: 'permanent', reason: `webhook ${address} not configured` });
    }
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const kind = classifyWebhookStatus(response.status);
      return kind === 'ok' ? ok(undefined) : err({ kind, reason: `webhook ${address} HTTP ${String(response.status)}` });
    } catch (error: unknown) {
      return err({ kind: 'transient', reason: `webhook ${address}: ${error instanceof Error ? error.name : 'error'}` });
    }
  }
}
