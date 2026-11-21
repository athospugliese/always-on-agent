import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, sum } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { runUsage } from '../db/schema';
import type { RunUsageReceipt } from './usage.core';
import type { AgentId, RoutineId } from '../shared/ids';

@Injectable()
export class RunUsageRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(receipt: RunUsageReceipt, executor: Executor = this.db): Promise<void> {
    await executor.insert(runUsage).values(receipt).onConflictDoNothing({ target: runUsage.runId });
  }

  async recentRoutineCosts(routineId: RoutineId, limit: number): Promise<ReadonlyArray<number>> {
    const rows = await this.db
      .select({ costUsd: runUsage.costUsd })
      .from(runUsage)
      .where(and(eq(runUsage.routineId, routineId), inArray(runUsage.outcome, ['sent', 'silent', 'deferred'])))
      .orderBy(desc(runUsage.createdAt))
      .limit(limit);
    return rows.map((row) => row.costUsd);
  }

  async recordedOccurrences(routineId: RoutineId, since: Date): Promise<ReadonlySet<number>> {
    const rows = await this.db
      .select({ occurrenceDueAt: runUsage.occurrenceDueAt })
      .from(runUsage)
      .where(and(eq(runUsage.routineId, routineId), gte(runUsage.occurrenceDueAt, since)));
    return new Set(rows.flatMap((row) => (row.occurrenceDueAt === null ? [] : [row.occurrenceDueAt.getTime()])));
  }

  async spentSince(agentId: AgentId, since: Date): Promise<number> {
    const [row] = await this.db
      .select({ total: sum(runUsage.costUsd).mapWith(Number) })
      .from(runUsage)
      .where(and(eq(runUsage.agentId, agentId), gte(runUsage.createdAt, since)));
    return row?.total ?? 0;
  }
}
