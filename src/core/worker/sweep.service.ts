import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { DB, type Database } from '../db/db.module';
import { ApprovalRepository } from '../approval/approval.repository';
import { InboxRepository } from '../inbox/inbox.repository';
import { TriggerService } from '../trigger/trigger.service';
import { UserLockService } from './user-lock.service';

@Injectable()
export class SweepService {
  private readonly logger = new Logger(SweepService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly inbox: InboxRepository,
    private readonly approvals: ApprovalRepository,
    private readonly locks: UserLockService,
    private readonly trigger: TriggerService,
  ) {}

  async sweep(now: Date): Promise<void> {
    await this.releaseOrphanedEvents();
    for (const userId of await this.approvals.expireDue(now)) {
      this.logger.warn(`approvals expired user=${userId}`);
      await this.trigger.triggerRun(userId);
    }
    const cutoff = new Date(now.getTime() - this.config.stalePendingMs);
    const users = await this.inbox.usersWithPendingOlderThan(cutoff);
    for (const userId of users) {
      await this.trigger.triggerRun(userId);
    }
    if (users.length > 0) {
      this.logger.log(`sweep retriggered users=${String(users.length)}`);
    }
    await this.trigger.triggerDispatch();
  }

  private async releaseOrphanedEvents(): Promise<void> {
    for (const userId of await this.inbox.usersWithProcessing()) {
      const released = await this.locks.withUserLock(userId, () => this.inbox.releaseOrphaned(this.db, userId));
      if (released.ok && released.value > 0) {
        this.logger.warn(`sweep released orphaned events user=${userId} count=${String(released.value)}`);
        await this.trigger.triggerRun(userId);
      }
    }
  }
}
