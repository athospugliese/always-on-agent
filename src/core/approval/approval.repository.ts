import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { approvals } from '../db/schema';
import type { PendingApprovalRow } from '../worker/worker.core';
import type { ApprovalRecord, ApprovalVerdict } from './approval.core';

@Injectable()
export class ApprovalRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(
    executor: Executor,
    userId: string,
    sessionId: string,
    rows: ReadonlyArray<PendingApprovalRow>,
  ): Promise<void> {
    if (rows.length === 0) {
      return;
    }
    await executor.insert(approvals).values(
      rows.map((row) => ({
        id: row.id,
        sessionId,
        userId,
        callId: row.callId,
        toolName: row.toolName,
        arguments: row.arguments,
        status: 'pending',
        expiresAt: row.expiresAt,
      })),
    );
  }

  async decide(
    approvalId: string,
    sessionId: string,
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

  async forCalls(sessionId: string, callIds: ReadonlyArray<string>): Promise<ReadonlyArray<ApprovalRecord>> {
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

  async expireDue(now: Date): Promise<ReadonlyArray<string>> {
    const expired = await this.db
      .update(approvals)
      .set({ status: 'expired', decidedAt: sql`now()` })
      .where(and(eq(approvals.status, 'pending'), lt(approvals.expiresAt, now)))
      .returning({ userId: approvals.userId });
    return [...new Set(expired.map((row) => row.userId))];
  }
}
