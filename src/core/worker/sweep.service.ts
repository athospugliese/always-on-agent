import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { DB, type Database } from '../db/db.module';
import { ApprovalRepository } from '../approval/approval.repository';
import { InboxRepository } from '../inbox/inbox.repository';
import { HeartbeatService } from '../routines/heartbeat.service';
import { TriggerService } from '../trigger/trigger.service';
import { RunLockService } from './run-lock.service';

@Injectable()
export class SweepService {
  private readonly logger = new Logger(SweepService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly inbox: InboxRepository,
    private readonly approvals: ApprovalRepository,
    private readonly locks: RunLockService,
    private readonly trigger: TriggerService,
    private readonly heartbeat: HeartbeatService,
  ) {}

  async sweep(now: Date): Promise<void> {
    await this.releaseOrphanedEvents();
    for (const key of await this.approvals.expireDue(now)) {
      this.logger.warn(`approvals expired agent=${key.agentId} conversation=${key.conversationId}`);
      await this.trigger.triggerRun(key);
    }
    const cutoff = new Date(now.getTime() - this.config.stalePendingMs);
    const stale = await this.inbox.keysWithPendingOlderThan(cutoff);
    for (const key of stale) {
      await this.trigger.triggerRun(key);
    }
    if (stale.length > 0) {
      this.logger.log(`sweep retriggered inboxes=${String(stale.length)}`);
    }
    for (const eventId of await this.inbox.unclassifiedOlderThan(cutoff)) {
      await this.trigger.triggerControl(eventId);
    }
    await this.heartbeat.check(now);
    await this.trigger.triggerDispatch();
  }

  private async releaseOrphanedEvents(): Promise<void> {
    for (const key of await this.inbox.keysWithProcessing()) {
      const released = await this.locks.withRunLock(key, () => this.inbox.releaseOrphaned(this.db, key));
      if (released.ok && released.value > 0) {
        this.logger.warn(
          `sweep released orphaned events agent=${key.agentId} conversation=${key.conversationId} count=${String(released.value)}`,
        );
        await this.trigger.triggerRun(key);
      }
    }
  }
}
