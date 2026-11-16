import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { AgentInputItem } from '@openai/agents';
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { sessionItems, sessions } from '../db/schema';

@Injectable()
export class SessionRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async openFor(userId: string): Promise<string> {
    await this.db
      .insert(sessions)
      .values({ id: randomUUID(), userId, status: 'active' })
      .onConflictDoNothing({ target: sessions.userId, where: sql`${sessions.status} <> 'closed'` });
    const [open] = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), ne(sessions.status, 'closed')))
      .limit(1);
    if (!open) {
      throw new Error(`No open session for user ${userId}`);
    }
    return open.id;
  }

  async openStateFor(userId: string): Promise<Readonly<{ id: string; pendingState: string | null }>> {
    const id = await this.openFor(userId);
    const [row] = await this.db
      .select({ status: sessions.status, pendingState: sessions.pendingState })
      .from(sessions)
      .where(eq(sessions.id, id));
    return { id, pendingState: row?.status === 'awaiting_approval' ? (row.pendingState ?? null) : null };
  }

  async setPending(executor: Executor, sessionId: string, pendingState: string | null): Promise<void> {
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

  async loadItems(sessionId: string): Promise<ReadonlyArray<AgentInputItem>> {
    const rows = await this.db
      .select({ item: sessionItems.item })
      .from(sessionItems)
      .where(eq(sessionItems.sessionId, sessionId))
      .orderBy(asc(sessionItems.seq));
    return rows.map((row) => row.item as AgentInputItem);
  }

  async append(executor: Executor, sessionId: string, items: ReadonlyArray<AgentInputItem>): Promise<void> {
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
      .values(items.map((item, index) => ({ sessionId, seq: start + index, item })));
    await executor.update(sessions).set({ updatedAt: sql`now()` }).where(eq(sessions.id, sessionId));
  }

  async removeLast(executor: Executor, sessionId: string, count: number): Promise<void> {
    if (count === 0) {
      return;
    }
    await executor.execute(sql`
      delete from session_items where session_id = ${sessionId} and seq in (
        select seq from session_items where session_id = ${sessionId} order by seq desc limit ${count}
      )`);
  }


  async clear(executor: Executor, sessionId: string): Promise<void> {
    await executor.delete(sessionItems).where(eq(sessionItems.sessionId, sessionId));
  }
}
