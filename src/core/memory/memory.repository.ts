import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { memory } from '../db/schema';
import type { MemoryWrite } from './memory.core';

@Injectable()
export class MemoryRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async load(userId: string, paths: ReadonlyArray<string>): Promise<ReadonlyMap<string, string>> {
    const rows = await this.db
      .select({ path: memory.path, content: memory.content })
      .from(memory)
      .where(and(eq(memory.userId, userId), inArray(memory.path, [...paths])));
    return new Map(rows.map((row) => [row.path, row.content]));
  }

  async listPaths(userId: string): Promise<ReadonlyArray<string>> {
    const rows = await this.db
      .select({ path: memory.path })
      .from(memory)
      .where(eq(memory.userId, userId))
      .orderBy(asc(memory.path));
    return rows.map((row) => row.path);
  }

  async upsert(executor: Executor, userId: string, writes: ReadonlyArray<MemoryWrite>): Promise<void> {
    if (writes.length === 0) {
      return;
    }
    await executor
      .insert(memory)
      .values(writes.map((write) => ({ userId, path: write.path, content: write.content })))
      .onConflictDoUpdate({
        target: [memory.userId, memory.path],
        set: { content: sql`excluded.content`, updatedAt: sql`now()` },
      });
  }
}
