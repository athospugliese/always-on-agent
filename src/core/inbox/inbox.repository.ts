import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, lt, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { events } from '../db/schema';
import type { InboxEvent, NewEvent } from './inbox.types';

type EventRow = typeof events.$inferSelect;

const toInboxEvent = (row: EventRow): InboxEvent => ({
  id: row.id,
  userId: row.userId,
  source: row.source,
  sourceId: row.sourceId,
  kind: row.kind,
  payload: row.payload,
  attempts: row.attempts,
  createdAt: row.createdAt,
});

@Injectable()
export class InboxRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(event: NewEvent, id: string, executor: Executor = this.db): Promise<boolean> {
    const inserted = await executor
      .insert(events)
      .values({ id, ...event })
      .onConflictDoNothing({ target: [events.source, events.sourceId] })
      .returning({ id: events.id });
    return inserted.length > 0;
  }

  async claimPending(
    userId: string,
    runId: string,
    onlyKinds: ReadonlyArray<string> | null = null,
  ): Promise<ReadonlyArray<InboxEvent>> {
    const rows = await this.db
      .update(events)
      .set({ status: 'processing', runId, attempts: sql`${events.attempts} + 1` })
      .where(
        and(
          eq(events.userId, userId),
          eq(events.status, 'pending'),
          onlyKinds === null ? undefined : inArray(events.kind, [...onlyKinds]),
        ),
      )
      .returning();
    return rows.map(toInboxEvent);
  }

  async markDone(executor: Executor, eventIds: ReadonlyArray<string>): Promise<void> {
    await this.setFinalStatus(executor, eventIds, 'done');
  }

  async markFailed(eventIds: ReadonlyArray<string>): Promise<void> {
    await this.setFinalStatus(this.db, eventIds, 'failed');
  }

  async markFailedWith(executor: Executor, eventIds: ReadonlyArray<string>): Promise<void> {
    await this.setFinalStatus(executor, eventIds, 'failed');
  }

  async release(eventIds: ReadonlyArray<string>): Promise<void> {
    if (eventIds.length === 0) {
      return;
    }
    await this.db
      .update(events)
      .set({ status: 'pending', runId: null })
      .where(and(inArray(events.id, [...eventIds]), eq(events.status, 'processing')));
  }

  async releaseOrphaned(executor: Executor, userId: string): Promise<number> {
    const released = await executor
      .update(events)
      .set({ status: 'pending', runId: null })
      .where(and(eq(events.userId, userId), eq(events.status, 'processing')))
      .returning({ id: events.id });
    return released.length;
  }

  async usersWithProcessing(): Promise<ReadonlyArray<string>> {
    const rows = await this.db
      .selectDistinct({ userId: events.userId })
      .from(events)
      .where(eq(events.status, 'processing'));
    return rows.map((row) => row.userId);
  }

  async usersWithPendingOlderThan(cutoff: Date): Promise<ReadonlyArray<string>> {
    const rows = await this.db
      .selectDistinct({ userId: events.userId })
      .from(events)
      .where(and(eq(events.status, 'pending'), lt(events.createdAt, cutoff)));
    return rows.map((row) => row.userId);
  }

  async hasPending(userId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.userId, userId), eq(events.status, 'pending')))
      .orderBy(asc(events.createdAt))
      .limit(1);
    return rows.length > 0;
  }

  private async setFinalStatus(
    executor: Executor,
    eventIds: ReadonlyArray<string>,
    status: 'done' | 'failed',
  ): Promise<void> {
    if (eventIds.length === 0) {
      return;
    }
    await executor
      .update(events)
      .set({ status, processedAt: sql`now()` })
      .where(and(inArray(events.id, [...eventIds]), eq(events.status, 'processing')));
  }
}
