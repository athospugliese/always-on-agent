import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { agentActiveVersions, agents, events } from '../db/schema';
import { needsControlClassification } from '../control/control.core';
import { MESSAGE_RECEIVED, type InboxEvent, type InboxKey, type NewEvent } from './inbox.types';
import type { AgentId, ConversationId, EventId, RunId } from '../shared/ids';

type EventRow = typeof events.$inferSelect;

const toInboxEvent = (row: EventRow): InboxEvent => ({
  id: row.id,
  scope: {
    orgId: row.orgId,
    agentId: row.agentId,
    conversationId: row.conversationId,
    personId: row.personId,
  },
  source: row.source,
  sourceId: row.sourceId,
  kind: row.kind,
  schemaVersion: row.schemaVersion,
  payload: row.payload,
  attempts: row.attempts,
  createdAt: row.createdAt,
  controlIntent: row.controlIntent,
});

const matchesKey = (key: InboxKey) =>
  and(eq(events.agentId, key.agentId), eq(events.conversationId, key.conversationId));

const ownedByActiveAgent = sql`exists (select 1 from ${agents} inner join ${agentActiveVersions} on ${agentActiveVersions.agentId} = ${agents.id} where ${agents.id} = ${events.agentId} and ${agents.status} = 'active')`;

@Injectable()
export class InboxRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(event: NewEvent, id: EventId, executor: Executor = this.db): Promise<boolean> {
    const inserted = await executor
      .insert(events)
      .values({
        id,
        orgId: event.scope.orgId,
        agentId: event.scope.agentId,
        conversationId: event.scope.conversationId,
        personId: event.scope.personId,
        source: event.source,
        sourceId: event.sourceId,
        kind: event.kind,
        schemaVersion: event.schemaVersion,
        payload: event.payload,
        classifiedAt: needsControlClassification(event) ? null : sql`now()`,
      })
      .onConflictDoNothing({ target: [events.agentId, events.source, events.sourceId] })
      .returning({ id: events.id });
    return inserted.length > 0;
  }

  async claimPending(
    key: InboxKey,
    runId: RunId,
    onlyKinds: ReadonlyArray<string> | null = null,
  ): Promise<ReadonlyArray<InboxEvent>> {
    const rows = await this.db
      .update(events)
      .set({ status: 'processing', runId, attempts: sql`${events.attempts} + 1` })
      .where(
        and(
          matchesKey(key),
          eq(events.status, 'pending'),
          or(ne(events.kind, MESSAGE_RECEIVED), isNotNull(events.classifiedAt)),
          sql`${events.createdAt} < coalesce((
            select min(waiting.created_at) from ${events} as waiting
            where waiting.agent_id = ${key.agentId}
              and waiting.conversation_id = ${key.conversationId}
              and waiting.status = 'pending'
              and waiting.kind = ${MESSAGE_RECEIVED}
              and waiting.classified_at is null
          ), 'infinity'::timestamptz)`,
          onlyKinds === null ? undefined : inArray(events.kind, [...onlyKinds]),
        ),
      )
      .returning();
    return rows.map(toInboxEvent);
  }

  async findUnclassified(id: EventId): Promise<InboxEvent | null> {
    const [row] = await this.db
      .select()
      .from(events)
      .where(and(eq(events.id, id), eq(events.status, 'pending'), isNull(events.classifiedAt)));
    return row === undefined ? null : toInboxEvent(row);
  }

  async classify(executor: Executor, id: EventId, intent: string, done: boolean): Promise<boolean> {
    const updated = await executor
      .update(events)
      .set({
        classifiedAt: sql`now()`,
        controlIntent: intent,
        ...(done ? { status: 'done', processedAt: sql`now()` } : {}),
      })
      .where(and(eq(events.id, id), eq(events.status, 'pending'), isNull(events.classifiedAt)))
      .returning({ id: events.id });
    return updated.length > 0;
  }

  async unclassifiedOlderThan(cutoff: Date): Promise<ReadonlyArray<EventId>> {
    const rows = await this.db
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.status, 'pending'), isNull(events.classifiedAt), lt(events.createdAt, cutoff), ownedByActiveAgent));
    return rows.map((row) => row.id);
  }

  async isRunning(agentId: AgentId, conversationId: ConversationId | null): Promise<boolean> {
    const rows = await this.db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          eq(events.agentId, agentId),
          conversationId === null ? undefined : eq(events.conversationId, conversationId),
          eq(events.status, 'processing'),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async insertClassified(executor: Executor, event: NewEvent, id: EventId, intent: string): Promise<boolean> {
    const inserted = await executor
      .insert(events)
      .values({
        id,
        orgId: event.scope.orgId,
        agentId: event.scope.agentId,
        conversationId: event.scope.conversationId,
        personId: event.scope.personId,
        source: event.source,
        sourceId: event.sourceId,
        kind: event.kind,
        schemaVersion: event.schemaVersion,
        payload: event.payload,
        classifiedAt: sql`now()`,
        controlIntent: intent,
      })
      .onConflictDoNothing({ target: [events.agentId, events.source, events.sourceId] })
      .returning({ id: events.id });
    return inserted.length > 0;
  }

  async pendingOf(key: InboxKey): Promise<ReadonlyArray<InboxEvent>> {
    const rows = await this.db
      .select()
      .from(events)
      .where(and(matchesKey(key), eq(events.status, 'pending')));
    return rows.map(toInboxEvent);
  }

  async markDone(executor: Executor, eventIds: ReadonlyArray<EventId>): Promise<void> {
    await this.setFinalStatus(executor, eventIds, 'done');
  }

  async markFailed(eventIds: ReadonlyArray<EventId>): Promise<void> {
    await this.setFinalStatus(this.db, eventIds, 'failed');
  }

  async markFailedWith(executor: Executor, eventIds: ReadonlyArray<EventId>): Promise<void> {
    await this.setFinalStatus(executor, eventIds, 'failed');
  }

  async markCancelled(executor: Executor, eventIds: ReadonlyArray<EventId>): Promise<void> {
    await this.setFinalStatus(executor, eventIds, 'cancelled');
  }

  async releaseWith(executor: Executor, eventIds: ReadonlyArray<EventId>): Promise<void> {
    if (eventIds.length === 0) {
      return;
    }
    await executor
      .update(events)
      .set({ status: 'pending', runId: null })
      .where(and(inArray(events.id, [...eventIds]), eq(events.status, 'processing')));
  }

  async unclaim(executor: Executor, eventIds: ReadonlyArray<EventId>): Promise<void> {
    if (eventIds.length === 0) {
      return;
    }
    await executor
      .update(events)
      .set({ status: 'pending', runId: null, attempts: sql`greatest(${events.attempts} - 1, 0)` })
      .where(and(inArray(events.id, [...eventIds]), eq(events.status, 'processing')));
  }

  async release(eventIds: ReadonlyArray<EventId>): Promise<void> {
    if (eventIds.length === 0) {
      return;
    }
    await this.db
      .update(events)
      .set({ status: 'pending', runId: null })
      .where(and(inArray(events.id, [...eventIds]), eq(events.status, 'processing')));
  }

  async releaseOrphaned(executor: Executor, key: InboxKey): Promise<number> {
    const released = await executor
      .update(events)
      .set({ status: 'pending', runId: null })
      .where(and(matchesKey(key), eq(events.status, 'processing')))
      .returning({ id: events.id });
    return released.length;
  }

  async keysWithProcessing(): Promise<ReadonlyArray<InboxKey>> {
    return this.distinctKeys(eq(events.status, 'processing'));
  }

  async keysWithPendingOlderThan(cutoff: Date): Promise<ReadonlyArray<InboxKey>> {
    return this.distinctKeys(
      and(eq(events.status, 'pending'), lt(events.createdAt, cutoff), ownedByActiveAgent) ?? eq(events.status, 'pending'),
    );
  }

  async hasPending(key: InboxKey): Promise<boolean> {
    const rows = await this.db
      .select({ id: events.id })
      .from(events)
      .where(and(matchesKey(key), eq(events.status, 'pending')))
      .orderBy(asc(events.createdAt))
      .limit(1);
    return rows.length > 0;
  }

  private async distinctKeys(condition: SQL): Promise<ReadonlyArray<InboxKey>> {
    const rows = await this.db
      .selectDistinct({ agentId: events.agentId, conversationId: events.conversationId })
      .from(events)
      .where(condition);
    return rows;
  }

  private async setFinalStatus(
    executor: Executor,
    eventIds: ReadonlyArray<EventId>,
    status: 'done' | 'failed' | 'cancelled',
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
