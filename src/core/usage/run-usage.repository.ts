import { Inject, Injectable } from '@nestjs/common';
import { DB, type Database, type Executor } from '../db/db.module';
import { runUsage } from '../db/schema';
import type { RunUsageReceipt } from './usage.core';

@Injectable()
export class RunUsageRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(receipt: RunUsageReceipt, executor: Executor = this.db): Promise<void> {
    await executor.insert(runUsage).values(receipt);
  }
}
