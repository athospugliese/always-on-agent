import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AgentDirectory } from '../agents/agent.directory';
import { agentBehind } from '../agents/agents.errors';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { ControlRepository } from '../control/control.repository';
import { DB, type Database } from '../db/db.module';
import { PersonTimezoneService } from '../memory/person-timezone.service';
import { OutboxRepository } from '../outbox/outbox.repository';
import { TriggerService } from '../trigger/trigger.service';
import { RunUsageRepository } from '../usage/run-usage.repository';
import { dueOccurrences, heartbeatWindow, missedOccurrences, missedRoutineAlert } from './heartbeat.core';
import type { Routine } from './routine.core';
import { RoutineRepository } from './routine.repository';
import { runIdOf } from '../shared/ids';

@Injectable()
export class HeartbeatService {
  private readonly logger = new Logger(HeartbeatService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly routines: RoutineRepository,
    private readonly usage: RunUsageRepository,
    private readonly agents: AgentDirectory,
    private readonly outbox: OutboxRepository,
    private readonly timezones: PersonTimezoneService,
    private readonly trigger: TriggerService,
    private readonly controls: ControlRepository,
  ) {}

  async check(now: Date): Promise<number> {
    let alerts = 0;
    const controls = await this.controls.agentControls();
    for (const routine of await this.routines.listActive()) {
      const control = controls.get(routine.agentId);
      if (control === undefined || control.paused) {
        continue;
      }
      try {
        alerts += await this.checkRoutine(routine, control.changedAt, now);
      } catch (error) {
        this.logger.error(`heartbeat failed slug=${routine.slug}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (alerts > 0) {
      await this.trigger.triggerDispatch();
    }
    return alerts;
  }

  private async checkRoutine(routine: Routine, controlsChangedAt: Date, now: Date): Promise<number> {
    const anchor = await this.routines.timerAnchorOf(routine.id);
    if (anchor === null) {
      return 0;
    }
    const timezone =
      routine.timezone ?? (await this.timezones.timezoneFor(routine.orgId, routine.agentId, routine.ownerPersonId));
    const since = new Date(Math.max(routine.updatedAt.getTime(), controlsChangedAt.getTime()));
    const window = heartbeatWindow(since, now, this.config.routineHeartbeatMs);
    const due = dueOccurrences({ rrule: routine.rrule, timezone, anchor }, window);
    if (due.length === 0) {
      return 0;
    }
    const missed = missedOccurrences(
      due,
      await this.usage.recordedOccurrences(routine.id, window.from),
      await this.routines.alertedSince(routine.id, window.from),
    );
    let sent = 0;
    for (const occurrence of missed) {
      sent += (await this.alert(routine, occurrence, timezone)) ? 1 : 0;
    }
    return sent;
  }

  private async alert(routine: Routine, occurrence: Date, timezone: string): Promise<boolean> {
    const target = routine.alertTo ?? this.config.defaultReplyTo;
    const agent = agentBehind(await this.agents.resolve(routine.agentId));
    const identity =
      agent === null
        ? { name: routine.slug, avatarUrl: null }
        : { name: agent.identity.displayName, avatarUrl: agent.identity.avatarUrl };
    const recorded = await this.db.transaction(async (tx) => {
      const fresh = await this.routines.recordAlert(tx, routine.id, occurrence);
      if (fresh && target !== null) {
        await this.outbox.insertDrafts(
          tx,
          { orgId: routine.orgId, agentId: routine.agentId, conversationId: routine.conversationId, personId: routine.ownerPersonId },
          runIdOf(randomUUID()),
          [{ channel: target.channel, kind: 'message', body: { address: target.address, text: missedRoutineAlert(routine.slug, occurrence, timezone) } }],
          identity,
          false,
          false,
        );
      }
      return fresh;
    });
    if (recorded) {
      this.logger.warn(
        `routine missed slug=${routine.slug} occurrence=${occurrence.toISOString()}${target === null ? ' (no alert target)' : ''}`,
      );
    }
    return recorded && target !== null;
  }
}
