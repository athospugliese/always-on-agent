import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, lte } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { agents, orgs, timers } from '../db/schema';
import type { EventScope, InboxKey } from '../inbox/inbox.types';
import type { Timer, TimerKind, TimerOp, TimerPayload, TimerUpdate } from './scheduler.core';
import type { TimerId } from '../shared/ids';

type TimerRow = typeof timers.$inferSelect;

const toTimer = (row: TimerRow): Timer => ({
  id: row.id,
  scope: {
    orgId: row.orgId,
    agentId: row.agentId,
    conversationId: row.conversationId,
    personId: row.personId,
  },
  kind: row.kind as TimerKind,
  dueAt: row.dueAt,
  rrule: row.rrule,
  timezone: row.timezone,
  payload: row.payload as TimerPayload,
  createdAt: row.createdAt,
  routineId: row.routineId,
});

@Injectable()
export class TimerRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async listActive(key: InboxKey): Promise<ReadonlyArray<Timer>> {
    const rows = await this.db
      .select()
      .from(timers)
      .where(
        and(
          eq(timers.agentId, key.agentId),
          eq(timers.conversationId, key.conversationId),
          eq(timers.status, 'active'),
        ),
      )
      .orderBy(asc(timers.dueAt));
    return rows.map(toTimer);
  }

  async applyOps(executor: Executor, scope: EventScope, ops: ReadonlyArray<TimerOp>): Promise<void> {
    for (const op of ops) {
      switch (op.kind) {
        case 'create':
          await executor.insert(timers).values({
            id: op.timer.id,
            orgId: op.timer.scope.orgId,
            agentId: op.timer.scope.agentId,
            conversationId: op.timer.scope.conversationId,
            personId: op.timer.scope.personId,
            kind: op.timer.kind,
            dueAt: op.timer.dueAt,
            rrule: op.timer.rrule,
            timezone: op.timer.timezone,
            payload: op.timer.payload,
            status: 'active',
            createdAt: op.timer.createdAt,
          });
          break;
        case 'cancel':
          await executor
            .update(timers)
            .set({ status: 'cancelled' })
            .where(
              and(
                eq(timers.id, op.timerId),
                eq(timers.agentId, scope.agentId),
                eq(timers.conversationId, scope.conversationId),
                eq(timers.status, 'active'),
                isNull(timers.routineId),
              ),
            );
          break;
      }
    }
  }

  async lockDue(executor: Executor, now: Date, limit: number): Promise<ReadonlyArray<Timer>> {
    const rows = await executor
      .select({ timer: timers })
      .from(timers)
      .innerJoin(agents, eq(agents.id, timers.agentId))
      .innerJoin(orgs, eq(orgs.id, agents.orgId))
      .where(
        and(
          eq(timers.status, 'active'),
          lte(timers.dueAt, now),
          eq(agents.status, 'active'),
          eq(agents.paused, false),
          eq(orgs.paused, false),
        ),
      )
      .orderBy(asc(timers.dueAt))
      .limit(limit)
      .for('update', { of: timers, skipLocked: true });
    return rows.map((row) => toTimer(row.timer));
  }

  async applyUpdate(executor: Executor, timerId: TimerId, update: TimerUpdate): Promise<void> {
    switch (update.kind) {
      case 'done':
        await executor.update(timers).set({ status: 'done' }).where(eq(timers.id, timerId));
        return;
      case 'cancelled':
        await executor.update(timers).set({ status: 'cancelled' }).where(eq(timers.id, timerId));
        return;
      case 'advance':
        await executor.update(timers).set({ dueAt: update.dueAt }).where(eq(timers.id, timerId));
        return;
    }
  }
}
