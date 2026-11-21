import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { agents, approvals } from '../db/schema';
import { type EventScope, type InboxKey } from '../inbox/inbox.types';
import type { PendingApprovalRow } from '../worker/worker.core';
import type { ApprovalRecord, ApprovalVerdict } from './approval.core';
import type { ApprovalId, SessionId } from '../shared/ids';

@Injectable()
export class ApprovalRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(
    executor: Executor,
    scope: EventScope,
    sessionId: SessionId,
    rows: ReadonlyArray<PendingApprovalRow>,
  ): Promise<void> {
    if (rows.length === 0) {
      return;
    }
    await executor.insert(approvals).values(
      rows.map((row) => ({
        id: row.id,
        sessionId,
        orgId: scope.orgId,
        agentId: scope.agentId,
        conversationId: scope.conversationId,
        personId: scope.personId,
        callId: row.callId,
        toolName: row.toolName,
        arguments: row.arguments,
        status: 'pending',
        expiresAt: row.expiresAt,
      })),
    );
  }

  async decide(
    approvalId: ApprovalId,
    sessionId: SessionId,
    verdict: ApprovalVerdict,
    decidedBy: string,
    now: Date,
  ): Promise<boolean> {
    const updated = await this.db
      .update(approvals)
      .set({ status: verdict, decidedBy, decidedAt: sql`now()` })
      .where(
        and(
          eq(approvals.id, approvalId),
          eq(approvals.sessionId, sessionId),
          eq(approvals.status, 'pending'),
          gt(approvals.expiresAt, now),
        ),
      )
      .returning({ id: approvals.id });
    return updated.length > 0;
  }

  async forCalls(sessionId: SessionId, callIds: ReadonlyArray<string>): Promise<ReadonlyArray<ApprovalRecord>> {
    if (callIds.length === 0) {
      return [];
    }
    const rows = await this.db
      .select()
      .from(approvals)
      .where(and(eq(approvals.sessionId, sessionId), inArray(approvals.callId, [...callIds])));
    return rows.map((row) => ({
      id: row.id,
      callId: row.callId,
      toolName: row.toolName,
      arguments: row.arguments,
      status: row.status as ApprovalRecord['status'],
    }));
  }

  async scopeOf(approvalId: ApprovalId): Promise<EventScope | null> {
    const [row] = await this.db
      .select({
        orgId: approvals.orgId,
        agentId: approvals.agentId,
        conversationId: approvals.conversationId,
        personId: approvals.personId,
      })
      .from(approvals)
      .where(eq(approvals.id, approvalId))
      .limit(1);
    return row ?? null;
  }

  async rejectForCalls(
    executor: Executor,
    sessionId: SessionId,
    callIds: ReadonlyArray<string>,
  ): Promise<void> {
    if (callIds.length === 0) {
      return;
    }
    await executor
      .update(approvals)
      .set({ status: 'rejected', decidedAt: sql`now()` })
      .where(
        and(
          eq(approvals.sessionId, sessionId),
          inArray(approvals.callId, [...callIds]),
          eq(approvals.status, 'pending'),
        ),
      );
  }

  async expireDue(now: Date): Promise<ReadonlyArray<InboxKey>> {
    const expired = await this.db
      .update(approvals)
      .set({ status: 'expired', decidedAt: sql`now()` })
      .where(
        and(
          eq(approvals.status, 'pending'),
          lt(approvals.expiresAt, now),
          sql`exists (select 1 from ${agents} where ${agents.id} = ${approvals.agentId} and ${agents.status} = 'active')`,
        ),
      )
      .returning({ agentId: approvals.agentId, conversationId: approvals.conversationId });
    return [
      ...new Map(
        expired.map((row) => [`${row.agentId}:${row.conversationId}`, row] as const),
      ).values(),
    ];
  }
}
