import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { RunUsageRepository } from '../usage/run-usage.repository';
import { APP_CONFIG } from '../config/config.module';
import { DB, type Database } from '../db/db.module';
import { RUN_PRIORITY } from '../inbox/inbox.core';
import { InboxRepository } from '../inbox/inbox.repository';
import { MemoryRepository } from '../memory/memory.repository';
import { TriggerService } from '../trigger/trigger.service';
import { deliveryFailureEvent } from './delivery-failure.core';
import { planDeliveryEffect } from '../memory/pending-writes.core';
import { PendingWritesRepository } from '../memory/pending-writes.repository';
import type { AppConfig } from '../config/config.core';
import { ChannelRegistry } from './channel.registry';
import type { Delivery, DeliveryError } from './outbox.types';
import { assertNever } from '../shared/assert-never';
import { err, type Result } from '../shared/result';
import { idempotencyKeyFor, planDelivery } from './outbox.core';
import { OutboxRepository, type OutboxMessage } from './outbox.repository';
import { eventIdOf } from '../shared/ids';

const BATCH_SIZE = 20;
const LEASE_MS = 45_000;

@Injectable()
export class DispatcherService {
  private readonly logger = new Logger(DispatcherService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly repository: OutboxRepository,
    private readonly channels: ChannelRegistry,
    private readonly pendingWrites: PendingWritesRepository,
    private readonly memory: MemoryRepository,
    private readonly inbox: InboxRepository,
    private readonly trigger: TriggerService,
    private readonly usage: RunUsageRepository,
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
    const delivery: Delivery = {
      address: message.address,
      text: message.text,
      idempotencyKey: idempotencyKeyFor(message.id),
      identity: message.identity,
    };
    if (message.kind === 'message') {
      return sender.send(delivery);
    }
    if (message.approvalId === null || sender.sendApprovalRequest === undefined) {
      return err({ kind: 'permanent', reason: `${message.channel} cannot deliver approval requests` });
    }
    return sender.sendApprovalRequest(delivery, message.approvalId);
  }

  private async settle(message: OutboxMessage, delivery: 'sent' | 'failed', reason = ''): Promise<void> {
    const reported = await this.db.transaction(async (tx) => {
      const pending = await this.pendingWrites.lockPending(tx, message.runId);
      const fenced =
        delivery === 'sent'
          ? await this.repository.markSent(tx, message.id, message.attempts)
          : await this.repository.markFailed(tx, message.id, message.attempts);
      if (fenced && delivery === 'sent') {
        await this.usage.recordFirstReply(tx, message.runId, message.id);
      }
      const failureEvent = fenced && delivery === 'failed' && message.notifyOnFailure;
      if (failureEvent) {
        await this.inbox.insert(
          deliveryFailureEvent({
            ...message,
            outboxId: message.id,
            reason,
            discardedPaths: pending.map((entry) => entry.write.path),
          }),
          eventIdOf(randomUUID()),
          tx,
        );
      }
      const unsent = pending.length === 0 ? 0 : await this.repository.unsentCount(tx, message.runId);
      const effect = planDeliveryEffect(delivery, fenced, pending.length, unsent);
      switch (effect.kind) {
        case 'none':
          return failureEvent;
        case 'apply': {
          const applied: string[] = [];
          const stale: string[] = [];
          for (const entry of pending) {
            const written = await this.memory.writeGuarded(tx, entry.scope, entry.write, randomUUID);
            (written ? applied : stale).push(entry.id);
          }
          await this.pendingWrites.settle(tx, applied, 'applied');
          await this.pendingWrites.settle(tx, stale, 'discarded');
          this.logger.log(
            `delivery effects applied run=${message.runId} writes=${String(applied.length)} stale=${String(stale.length)}`,
          );
          return failureEvent;
        }
        case 'discard':
          await this.pendingWrites.settle(tx, pending.map((entry) => entry.id), 'discarded');
          this.logger.warn(`delivery effects discarded run=${message.runId} writes=${String(pending.length)}`);
          return failureEvent;
      }
    });
    if (reported) {
      await this.trigger.triggerRun({ agentId: message.agentId, conversationId: message.conversationId }, RUN_PRIORITY.recovery);
    }
  }

  private async deliver(message: OutboxMessage): Promise<void> {
    const outcome = await this.send(message);
    const plan = planDelivery(outcome, message.attempts, this.config.outboxMaxAttempts);
    switch (plan.kind) {
      case 'markSent':
        await this.settle(message, 'sent');
        this.logger.log(`outbox sent id=${message.id} channel=${message.channel}`);
        return;
      case 'retryLater':
        this.logger.warn(`outbox retry id=${message.id} attempts=${String(message.attempts)} reason=${plan.reason}`);
        return;
      case 'markFailed':
        await this.settle(message, 'failed', plan.reason);
        this.logger.error(`outbox failed id=${message.id} reason=${plan.reason}`);
        return;
      default:
        assertNever(plan);
    }
  }
}
