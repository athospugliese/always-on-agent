import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DB, type Database } from '../db/db.module';
import { InboxRepository } from '../inbox/inbox.repository';
import { TriggerService } from '../trigger/trigger.service';
import { planTimerFire, type Timer } from './scheduler.core';
import { TimerRepository } from './timer.repository';

const BATCH_SIZE = 50;

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly timers: TimerRepository,
    private readonly inbox: InboxRepository,
    private readonly trigger: TriggerService,
  ) {}

  async tick(now: Date): Promise<number> {
    const fired = await this.db.transaction(async (tx) => {
      const due = await this.timers.lockDue(tx, now, BATCH_SIZE);
      const results: Array<Readonly<{ timer: Timer; inserted: boolean; nextDueAt: Date | null }>> = [];
      for (const timer of due) {
        const fire = planTimerFire(timer, now);
        const inserted = await this.inbox.insert(fire.event, randomUUID(), tx);
        await this.timers.applyUpdate(tx, timer.id, fire.update);
        results.push({ timer, inserted, nextDueAt: fire.update.kind === 'advance' ? fire.update.dueAt : null });
        this.logger.log(
          `timer fired id=${timer.id} kind=${timer.kind} update=${fire.update.kind}${fire.update.kind === 'cancelled' ? ` reason=${fire.update.reason}` : ''}${inserted ? '' : ' duplicate'}`,
        );
      }
      return results;
    });
    for (const userId of new Set(fired.filter((item) => item.inserted).map((item) => item.timer.userId))) {
      await this.trigger.triggerRun(userId);
    }
    for (const item of fired) {
      if (item.nextDueAt !== null) {
        await this.trigger.triggerTickAt(item.timer.id, item.nextDueAt, now);
      }
    }
    return fired.length;
  }
}
