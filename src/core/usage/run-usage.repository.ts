import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, sql, sum } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { runUsage } from '../db/schema';
import type { RunUsageReceipt } from './usage.core';
import type { AgentId, OrgId, OutboxId, RoutineId, RunId } from '../shared/ids';
import type { LatencyRow } from './latency.core';

@Injectable()
export class RunUsageRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(receipt: RunUsageReceipt, executor: Executor = this.db): Promise<void> {
    await executor.insert(runUsage).values(receipt).onConflictDoNothing({ target: runUsage.runId });
  }

  async recordFirstReply(executor: Executor, runId: RunId, outboxId: OutboxId): Promise<void> {
    await executor.execute(sql`
      update run_usage set first_reply_ms = greatest(0, round(extract(epoch from (now() - origin.first_at)) * 1000))::int
      from (select min(created_at) as first_at from events where run_id = ${runId}) as origin
      where run_usage.run_id = ${runId}
        and run_usage.first_reply_ms is null
        and origin.first_at is not null
        and exists (select 1 from outbox where outbox.id = ${outboxId} and outbox.carries_effects)`);
  }

  async latencyByAgent(orgId: OrgId, since: Date, slug: string | null): Promise<ReadonlyArray<LatencyRow>> {
    const result = await this.db.execute<{ slug: string; runs: string; p50: number | null; p95: number | null }>(sql`
      select a.slug as slug,
             count(*)::text as runs,
             percentile_cont(0.5) within group (order by u.first_reply_ms) as p50,
             percentile_cont(0.95) within group (order by u.first_reply_ms) as p95
      from run_usage u join agents a on a.id = u.agent_id
      where u.org_id = ${orgId}
        and u.created_at >= ${since.toISOString()}::timestamptz
        and u.first_reply_ms is not null
        ${slug === null ? sql`` : sql`and a.slug = ${slug}`}
      group by a.slug
      order by a.slug`);
    return result.rows.map((row) => ({ slug: row.slug, runs: Number(row.runs), p50Ms: row.p50, p95Ms: row.p95 }));
  }

  async lastRoutineRun(routineId: RoutineId): Promise<Date | null> {
    const [row] = await this.db
      .select({ createdAt: runUsage.createdAt })
      .from(runUsage)
      .where(and(eq(runUsage.routineId, routineId), inArray(runUsage.outcome, ['sent', 'silent'])))
      .orderBy(desc(runUsage.createdAt))
      .limit(1);
    return row?.createdAt ?? null;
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
