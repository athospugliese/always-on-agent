import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, sum } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { runUsage } from '../db/schema';
import type { RunUsageReceipt } from './usage.core';

@Injectable()
export class RunUsageRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(receipt: RunUsageReceipt, executor: Executor = this.db): Promise<void> {
    await executor.insert(runUsage).values(receipt).onConflictDoNothing({ target: runUsage.runId });
  }

  async spentSince(agentId: string, since: Date): Promise<number> {
    const [row] = await this.db
      .select({ total: sum(runUsage.costUsd).mapWith(Number) })
      .from(runUsage)
      .where(and(eq(runUsage.agentId, agentId), gte(runUsage.createdAt, since)));
    return row?.total ?? 0;
  }
}
