import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { ChannelRegistry, type DeliveryError } from '../registry/channel.registry';
import { assertNever } from '../shared/assert-never';
import { err, type Result } from '../shared/result';
import { idempotencyKeyFor, planDelivery } from './outbox.core';
import { OutboxRepository, type OutboxMessage } from './outbox.repository';

const BATCH_SIZE = 20;
const LEASE_MS = 45_000;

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

  private async send(message: OutboxMessage): Promise<Result<void, DeliveryError>> {
    const sender = this.channels.find(message.channel);
    if (!sender) {
      return err({ kind: 'transient', reason: `no sender for ${message.channel}` });
    }
    const key = idempotencyKeyFor(message.id);
    if (message.kind === 'message') {
      return sender.send(message.address, message.text, key);
    }
    if (message.approvalId === null || sender.sendApprovalRequest === undefined) {
      return err({ kind: 'permanent', reason: `${message.channel} cannot deliver approval requests` });
    }
    return sender.sendApprovalRequest(message.address, message.text, message.approvalId, key);
  }

  private async deliver(message: OutboxMessage): Promise<void> {
    const outcome = await this.send(message);
    const plan = planDelivery(outcome, message.attempts, this.config.outboxMaxAttempts);
    switch (plan.kind) {
      case 'markSent':
        await this.repository.markSent(message.id, message.attempts);
        this.logger.log(`outbox sent id=${message.id} channel=${message.channel}`);
        return;
      case 'retryLater':
        this.logger.warn(`outbox retry id=${message.id} attempts=${String(message.attempts)} reason=${plan.reason}`);
        return;
      case 'markFailed':
        await this.repository.markFailed(message.id, message.attempts);
        this.logger.error(`outbox failed id=${message.id} reason=${plan.reason}`);
        return;
      default:
        assertNever(plan);
    }
  }
}
