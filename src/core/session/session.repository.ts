import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { AgentInputItem } from '@openai/agents';
import { and, asc, between, desc, eq, ne, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { sessionItems, sessions } from '../db/schema';
import { parsePauseReason, type PauseReason } from '../guards/budget.core';
import type { SessionState } from '../worker/worker.core';
import type { StoredSessionItem } from './window.core';
import type { SessionHit, SessionReadItem } from './session-read.core';
import type { Checkpoint } from './checkpoint.core';
import type { EventScope, InboxKey } from '../inbox/inbox.types';
import { sessionIdOf, type AgentId, type ConversationId, type SessionId } from '../shared/ids';

@Injectable()
export class SessionRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async openFor(scope: EventScope): Promise<SessionId> {
    await this.db
      .insert(sessions)
      .values({
        id: sessionIdOf(randomUUID()),
        orgId: scope.orgId,
        agentId: scope.agentId,
        conversationId: scope.conversationId,
        status: 'active',
      })
      .onConflictDoNothing({
        target: [sessions.agentId, sessions.conversationId],
        where: sql`${sessions.status} <> 'closed'`,
      });
    const [open] = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(this.matchesKey(scope), ne(sessions.status, 'closed')))
      .limit(1);
    if (!open) {
      throw new Error(`No open session for agent ${scope.agentId} conversation ${scope.conversationId}`);
    }
    return open.id;
  }

  async openStateFor(
    scope: EventScope,
  ): Promise<Readonly<{ id: SessionId; pendingState: string | null; pauseReason: PauseReason | null }>> {
    const id = await this.openFor(scope);
    const [row] = await this.db
      .select({ status: sessions.status, pendingState: sessions.pendingState, pauseReason: sessions.pauseReason })
      .from(sessions)
      .where(eq(sessions.id, id));
    return {
      id,
      pendingState: row?.status === 'awaiting_approval' ? (row.pendingState ?? null) : null,
      pauseReason: row?.status === 'paused' ? parsePauseReason(row.pauseReason) : null,
    };
  }

  async isPaused(agentId: AgentId, conversationId: ConversationId): Promise<boolean> {
    const [row] = await this.db
      .select({ status: sessions.status })
      .from(sessions)
      .where(and(this.matchesKey({ agentId, conversationId }), eq(sessions.status, 'paused')));
    return row !== undefined;
  }

  async setState(executor: Executor, sessionId: SessionId, state: SessionState): Promise<void> {
    await executor
      .update(sessions)
      .set({
        status: state.status,
        pendingState: state.pendingState,
        pauseReason: state.pauseReason,
        pendingVersion: sql`${sessions.pendingVersion} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(sessions.id, sessionId));
  }

  private matchesKey(key: InboxKey) {
    return and(eq(sessions.agentId, key.agentId), eq(sessions.conversationId, key.conversationId));
  }

  async setPending(executor: Executor, sessionId: SessionId, pendingState: string | null): Promise<void> {
    await executor
      .update(sessions)
      .set({
        status: pendingState === null ? 'active' : 'awaiting_approval',
        pendingState,
        pendingVersion: sql`${sessions.pendingVersion} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(sessions.id, sessionId));
  }

  async loadItems(sessionId: SessionId): Promise<ReadonlyArray<StoredSessionItem<AgentInputItem>>> {
    const rows = await this.db
      .select({
        seq: sessionItems.seq,
        kind: sessionItems.kind,
        coversThroughSeq: sessionItems.coversThroughSeq,
        item: sessionItems.item,
      })
      .from(sessionItems)
      .where(eq(sessionItems.sessionId, sessionId))
      .orderBy(asc(sessionItems.seq));
    return rows.map((row) => ({
      seq: row.seq,
      kind: row.kind === 'summary' ? 'summary' : 'item',
      coversThroughSeq: row.coversThroughSeq,
      item: row.item as AgentInputItem,
    }));
  }

  async readRange(sessionId: SessionId, fromSeq: number, toSeq: number): Promise<ReadonlyArray<SessionReadItem>> {
    const rows = await this.db
      .select({ seq: sessionItems.seq, kind: sessionItems.kind, item: sessionItems.item })
      .from(sessionItems)
      .where(and(eq(sessionItems.sessionId, sessionId), between(sessionItems.seq, fromSeq, toSeq)))
      .orderBy(asc(sessionItems.seq));
    return rows.map((row) => ({ seq: row.seq, kind: row.kind === 'summary' ? 'summary' : 'item', item: row.item }));
  }

  async resultOf(sessionId: SessionId, callId: string): Promise<unknown> {
    const [row] = await this.db
      .select({ item: sessionItems.item })
      .from(sessionItems)
      .where(
        and(
          eq(sessionItems.sessionId, sessionId),
          sql`${sessionItems.item}->>'type' = 'function_call_result'`,
          sql`${sessionItems.item}->>'callId' = ${callId}`,
        ),
      )
      .limit(1);
    return row?.item ?? null;
  }

  async search(sessionId: SessionId, query: string, limit: number): Promise<ReadonlyArray<SessionHit>> {
    if (query === '') {
      return [];
    }
    const tsQuery = sql`websearch_to_tsquery('simple', ${query})`;
    const rows = await this.db
      .select({
        seq: sessionItems.seq,
        createdAt: sessionItems.createdAt,
        snippet: sql<string>`ts_headline('simple', ${sessionItems.item}::text, ${tsQuery}, 'MaxWords=25, MinWords=8, MaxFragments=1')`,
      })
      .from(sessionItems)
      .where(and(eq(sessionItems.sessionId, sessionId), sql`${sessionItems.search} @@ ${tsQuery}`))
      .orderBy(desc(sql`ts_rank(${sessionItems.search}, ${tsQuery})`))
      .limit(limit);
    return rows;
  }

  async appendSummary(
    executor: Executor,
    sessionId: SessionId,
    item: AgentInputItem,
    coversThroughSeq: number,
  ): Promise<void> {
    const start = await this.nextSeq(executor, sessionId);
    await executor.insert(sessionItems).values({ sessionId, seq: start, kind: 'summary', item, coversThroughSeq });
    await executor.update(sessions).set({ updatedAt: sql`now()` }).where(eq(sessions.id, sessionId));
  }

  private async nextSeq(executor: Executor, sessionId: SessionId): Promise<number> {
    await executor.select({ id: sessions.id }).from(sessions).where(eq(sessions.id, sessionId)).for('update');
    const [last] = await executor
      .select({ seq: sessionItems.seq })
      .from(sessionItems)
      .where(eq(sessionItems.sessionId, sessionId))
      .orderBy(desc(sessionItems.seq))
      .limit(1);
    return (last?.seq ?? 0) + 1;
  }

  async trailingCheckpoints(sessionId: SessionId, limit: number): Promise<ReadonlyArray<unknown>> {
    const rows = await this.db
      .select({ checkpoint: sessionItems.checkpoint })
      .from(sessionItems)
      .where(eq(sessionItems.sessionId, sessionId))
      .orderBy(desc(sessionItems.seq))
      .limit(limit);
    return rows.map((row) => row.checkpoint);
  }

  async append(
    executor: Executor,
    sessionId: SessionId,
    items: ReadonlyArray<AgentInputItem>,
    checkpoint: Checkpoint | null = null,
  ): Promise<void> {
    if (items.length === 0) {
      return;
    }
    await executor.select({ id: sessions.id }).from(sessions).where(eq(sessions.id, sessionId)).for('update');
    const [last] = await executor
      .select({ seq: sessionItems.seq })
      .from(sessionItems)
      .where(eq(sessionItems.sessionId, sessionId))
      .orderBy(desc(sessionItems.seq))
      .limit(1);
    const start = (last?.seq ?? 0) + 1;
    await executor
      .insert(sessionItems)
      .values(items.map((item, index) => ({ sessionId, seq: start + index, item, checkpoint })));
    await executor.update(sessions).set({ updatedAt: sql`now()` }).where(eq(sessions.id, sessionId));
  }

}
