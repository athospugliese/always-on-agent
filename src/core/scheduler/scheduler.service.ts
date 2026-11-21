import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DB, type Database, type Executor } from '../db/db.module';
import { inboxKeyOf, RUN_PRIORITY } from '../inbox/inbox.core';
import { InboxRepository } from '../inbox/inbox.repository';
import { TriggerService } from '../trigger/trigger.service';
import { ControlRepository } from '../control/control.repository';
import { PersonTimezoneService } from '../memory/person-timezone.service';
import { RoutineRepository } from '../routines/routine.repository';
import { planTimerFire, type RoutineFire, type Timer } from './scheduler.core';
import { TimerRepository } from './timer.repository';

const BATCH_SIZE = 50;

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly timers: TimerRepository,
    private readonly routines: RoutineRepository,
    private readonly timezones: PersonTimezoneService,
    private readonly controls: ControlRepository,
    private readonly inbox: InboxRepository,
    private readonly trigger: TriggerService,
  ) {}

  async tick(now: Date): Promise<number> {
    const fired = await this.db.transaction(async (tx) => {
      const paused = await this.controls.pausedAgentIds();
      const due = (await this.timers.lockDue(tx, now, BATCH_SIZE)).filter((timer) => !paused.has(timer.scope.agentId));
      const results: Array<Readonly<{ timer: Timer; inserted: boolean; nextDueAt: Date | null }>> = [];
      for (const timer of due) {
        const fire = planTimerFire(timer, now, await this.routineFor(tx, timer));
        const inserted = fire.event === null ? false : await this.inbox.insert(fire.event, randomUUID(), tx);
        await this.timers.applyUpdate(tx, timer.id, fire.update);
        results.push({ timer, inserted, nextDueAt: fire.update.kind === 'advance' ? fire.update.dueAt : null });
        this.logger.log(
          `timer fired id=${timer.id} kind=${timer.kind} update=${fire.update.kind}${fire.update.kind === 'cancelled' ? ` reason=${fire.update.reason}` : ''}${inserted ? '' : ' duplicate'}`,
        );
      }
      return results;
    });
    const keys = new Map(
      fired
        .filter((item) => item.inserted)
        .map((item) => {
          const key = inboxKeyOf(item.timer.scope);
          return [`${key.agentId}:${key.conversationId}`, key] as const;
        }),
    );
    for (const key of keys.values()) {
      await this.trigger.triggerRun(key, RUN_PRIORITY.routine);
    }
    for (const item of fired) {
      if (item.nextDueAt !== null) {
        await this.trigger.triggerTickAt(item.timer.id, item.nextDueAt, now);
      }
    }
    return fired.length;
  }

  private async routineFor(executor: Executor, timer: Timer): Promise<RoutineFire | null> {
    if (timer.routineId === null) {
      return null;
    }
    const routine = await this.routines.findById(timer.routineId, executor);
    return routine === null
      ? null
      : {
          id: routine.id,
          initialMessage: routine.initialMessage,
          replyTo: routine.replyTo,
          timezone: routine.timezone ?? (await this.timezones.timezoneFor(routine.orgId, routine.agentId, routine.ownerPersonId)),
          active: routine.status === 'active',
        };
  }
}
