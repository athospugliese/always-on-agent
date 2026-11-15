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

  async popLast(sessionId: string): Promise<AgentInputItem | undefined> {
    const [last] = await this.db
      .select({ seq: sessionItems.seq, item: sessionItems.item })
      .from(sessionItems)
      .where(eq(sessionItems.sessionId, sessionId))
      .orderBy(desc(sessionItems.seq))
      .limit(1);
    if (!last) {
      return undefined;
    }
    await this.db
      .delete(sessionItems)
      .where(and(eq(sessionItems.sessionId, sessionId), eq(sessionItems.seq, last.seq)));
    return last.item as AgentInputItem;
  }

  async clear(sessionId: string): Promise<void> {
    await this.db.delete(sessionItems).where(eq(sessionItems.sessionId, sessionId));
  }
}
