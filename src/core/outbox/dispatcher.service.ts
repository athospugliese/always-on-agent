import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { ChannelRegistry } from '../registry/channel.registry';
import { assertNever } from '../shared/assert-never';
import { err } from '../shared/result';
import { planDelivery } from './outbox.core';
import { OutboxRepository, type OutboxMessage } from './outbox.repository';

const BATCH_SIZE = 20;
const LEASE_MS = 120_000;

@Injectable()
export class DispatcherService {
  private readonly logger = new Logger(DispatcherService.name);

  constructor(
    private readonly repository: OutboxRepository,
    private readonly channels: ChannelRegistry,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async dispatchPending(): Promise<number> {
    const messages = await this.repository.claimPending(this.channels.registered(), BATCH_SIZE, LEASE_MS);
    for (const message of messages) {
      await this.deliver(message);
    }
    return messages.length;
  }

  private async deliver(message: OutboxMessage): Promise<void> {
    const sender = this.channels.find(message.channel);
    const outcome = sender
      ? await sender.send(message.address, message.text)
      : err({ kind: 'transient' as const, reason: `no sender for ${message.channel}` });
    const plan = planDelivery(outcome, message.attempts, this.config.outboxMaxAttempts);
    switch (plan.kind) {
      case 'markSent':
        await this.repository.markSent(message.id);
        this.logger.log(`outbox sent id=${message.id} channel=${message.channel}`);
        return;
      case 'retryLater':
        this.logger.warn(`outbox retry id=${message.id} attempts=${String(message.attempts)} reason=${plan.reason}`);
        return;
      case 'markFailed':
        await this.repository.markFailed(message.id);
        this.logger.error(`outbox failed id=${message.id} reason=${plan.reason}`);
        return;
      default:
        assertNever(plan);
    }
  }
}
