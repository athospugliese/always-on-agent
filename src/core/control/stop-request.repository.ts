import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, isNull, or, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { stopRequests } from '../db/schema';
import type { AgentId, ConversationId, EventId, OrgId } from '../shared/ids';

export type StopRequest = Readonly<{
  orgId: OrgId;
  conversationId: ConversationId | null;
  agentId: AgentId | null;
  eventId: EventId;
}>;

const CLOCK_SKEW_MS = 5_000;

@Injectable()
export class StopRequestRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(executor: Executor, id: string, request: StopRequest, consumed: boolean): Promise<void> {
    await executor.insert(stopRequests).values({ id, ...request, ...(consumed ? { consumedAt: sql`now()` } : {}) });
  }

  async consumeFor(conversationId: ConversationId, agentId: AgentId, since: Date): Promise<boolean> {
    const consumed = await this.db
      .update(stopRequests)
      .set({ consumedAt: sql`now()` })
      .where(
        and(
          or(
            and(eq(stopRequests.conversationId, conversationId), or(isNull(stopRequests.agentId), eq(stopRequests.agentId, agentId))),
            and(isNull(stopRequests.conversationId), eq(stopRequests.agentId, agentId)),
          ),
          isNull(stopRequests.consumedAt),
          gte(stopRequests.requestedAt, new Date(since.getTime() - CLOCK_SKEW_MS)),
        ),
      )
      .returning({ id: stopRequests.id });
    return consumed.length > 0;
  }
}
