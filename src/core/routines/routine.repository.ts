import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type Database, type Executor } from '../db/db.module';
import { routineAlerts, routines, timers } from '../db/schema';
import { replyTargetSchema } from '../inbox/inbox.types';
import { memoryAccessSchema, requiredFileSchema, type Routine } from './routine.core';
import type { OrgId, RoutineId, TimerId } from '../shared/ids';

type RoutineRow = typeof routines.$inferSelect;

const requiredFilesSchema = z.array(requiredFileSchema);

const toRoutine = (row: RoutineRow): Routine => ({
  id: row.id,
  orgId: row.orgId,
  agentId: row.agentId,
  slug: row.slug,
  conversationId: row.conversationId,
  ownerPersonId: row.ownerPersonId,
  rrule: row.rrule,
  timezone: row.timezone,
  initialMessage: row.initialMessage,
  replyTo: replyTargetSchema.parse(row.replyTo),
  alertTo: row.alertTo === null ? null : replyTargetSchema.parse(row.alertTo),
  budgetUsd: row.budgetUsd,
  maxDurationMs: row.maxDurationMs,
  memoryAccess: memoryAccessSchema.parse(row.memoryAccess),
  requiredFiles: requiredFilesSchema.parse(row.requiredFiles),
  allowedTools: row.allowedTools,
  allowedDestinations: row.allowedDestinations,
  status: row.status === 'disabled' ? 'disabled' : 'active',
  eventKind: row.eventKind === 'memory.dream' ? 'memory.dream' : 'timer.due',
  updatedAt: row.updatedAt,
});

export type RoutineImport = Readonly<{
  routine: Routine;
  sourceHash: string;
  firstDueAt: Date | null;
  timerId: TimerId;
  now: Date;
}>;

export type RoutineImportOutcome = 'created' | 'updated' | 'unchanged';

@Injectable()
export class RoutineRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findById(id: RoutineId, executor: Executor = this.db): Promise<Routine | null> {
    const [row] = await executor.select().from(routines).where(eq(routines.id, id));
    return row === undefined ? null : toRoutine(row);
  }

  async findBySlug(orgId: OrgId, slug: string): Promise<Routine | null> {
    const [row] = await this.db
      .select()
      .from(routines)
      .where(and(eq(routines.orgId, orgId), eq(routines.slug, slug)));
    return row === undefined ? null : toRoutine(row);
  }

  async listActive(): Promise<ReadonlyArray<Routine>> {
    const rows = await this.db.select().from(routines).where(eq(routines.status, 'active'));
    return rows.map(toRoutine);
  }

  async timerAnchorOf(routineId: RoutineId): Promise<Date | null> {
    const [row] = await this.db
      .select({ createdAt: timers.createdAt })
      .from(timers)
      .where(and(eq(timers.routineId, routineId), eq(timers.status, 'active')));
    return row?.createdAt ?? null;
  }

  async alertedSince(routineId: RoutineId, since: Date): Promise<ReadonlySet<number>> {
    const rows = await this.db
      .select({ occurrenceDueAt: routineAlerts.occurrenceDueAt })
      .from(routineAlerts)
      .where(and(eq(routineAlerts.routineId, routineId), gte(routineAlerts.occurrenceDueAt, since)));
    return new Set(rows.map((row) => row.occurrenceDueAt.getTime()));
  }

  async recordAlert(executor: Executor, routineId: RoutineId, occurrenceDueAt: Date): Promise<boolean> {
    const inserted = await executor
      .insert(routineAlerts)
      .values({ routineId, occurrenceDueAt })
      .onConflictDoNothing()
      .returning({ routineId: routineAlerts.routineId });
    return inserted.length > 0;
  }

  async apply(entry: RoutineImport): Promise<RoutineImportOutcome> {
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: routines.id, sourceHash: routines.sourceHash })
        .from(routines)
        .where(and(eq(routines.orgId, entry.routine.orgId), eq(routines.slug, entry.routine.slug)))
        .for('update');
      if (existing?.sourceHash === entry.sourceHash) {
        return 'unchanged';
      }
      const routineId = existing?.id ?? entry.routine.id;
      const values = {
        orgId: entry.routine.orgId,
        agentId: entry.routine.agentId,
        slug: entry.routine.slug,
        conversationId: entry.routine.conversationId,
        ownerPersonId: entry.routine.ownerPersonId,
        rrule: entry.routine.rrule,
        timezone: entry.routine.timezone,
        initialMessage: entry.routine.initialMessage,
        replyTo: entry.routine.replyTo,
        alertTo: entry.routine.alertTo,
        budgetUsd: entry.routine.budgetUsd,
        maxDurationMs: entry.routine.maxDurationMs,
        memoryAccess: entry.routine.memoryAccess,
        requiredFiles: [...entry.routine.requiredFiles],
        allowedTools: [...entry.routine.allowedTools],
        allowedDestinations: [...entry.routine.allowedDestinations],
        status: entry.routine.status,
        eventKind: entry.routine.eventKind,
        sourceHash: entry.sourceHash,
        updatedAt: entry.now,
      };
      if (existing === undefined) {
        await tx.insert(routines).values({ id: routineId, ...values });
      } else {
        await tx.update(routines).set(values).where(eq(routines.id, routineId));
      }
      await this.upsertTimer(tx, routineId, entry);
      return existing === undefined ? 'created' : 'updated';
    });
  }

  private async upsertTimer(executor: Executor, routineId: RoutineId, entry: RoutineImport): Promise<void> {
    const active = entry.routine.status === 'active' && entry.firstDueAt !== null;
    const timer = {
      orgId: entry.routine.orgId,
      agentId: entry.routine.agentId,
      conversationId: entry.routine.conversationId,
      personId: entry.routine.eventKind === 'memory.dream' ? null : entry.routine.ownerPersonId,
      kind: 'schedule',
      dueAt: entry.firstDueAt ?? entry.now,
      rrule: entry.routine.rrule,
      timezone: entry.routine.timezone,
      payload: { note: entry.routine.initialMessage, replyTo: entry.routine.replyTo },
      status: active ? 'active' : 'cancelled',
    };
    const [existing] = await executor.select({ id: timers.id }).from(timers).where(eq(timers.routineId, routineId));
    if (existing === undefined) {
      await executor.insert(timers).values({ id: entry.timerId, routineId, createdAt: entry.now, ...timer });
      return;
    }
    await executor.update(timers).set(timer).where(eq(timers.id, existing.id));
  }
}
