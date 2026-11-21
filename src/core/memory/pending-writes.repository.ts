import { Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Executor } from '../db/db.module';
import { pendingMemoryWrites } from '../db/schema';
import type { MemoryScope, MemoryWrite } from './memory.core';
import { scopeOfStored } from './pending-writes.core';
import type { RunId } from '../shared/ids';

export type PendingWrite = Readonly<{ id: string; scope: MemoryScope; write: MemoryWrite; createdAt: Date }>;

@Injectable()
export class PendingWritesRepository {
  async insert(
    executor: Executor,
    runId: RunId,
    scope: MemoryScope,
    writes: ReadonlyArray<MemoryWrite>,
    newId: () => string,
  ): Promise<void> {
    if (writes.length === 0) {
      return;
    }
    await executor.insert(pendingMemoryWrites).values(
      writes.map((write) => ({
        id: newId(),
        runId,
        orgId: scope.orgId,
        scope: scope.kind,
        agentId: scope.kind === 'org' ? null : scope.agentId,
        personId: scope.kind === 'person' ? scope.personId : null,
        path: write.path,
        content: write.content,
      })),
    );
  }

  async lockPending(executor: Executor, runId: RunId): Promise<ReadonlyArray<PendingWrite>> {
    const rows = await executor
      .select()
      .from(pendingMemoryWrites)
      .where(and(eq(pendingMemoryWrites.runId, runId), eq(pendingMemoryWrites.status, 'pending')))
      .for('update');
    return rows.flatMap((row) => {
      const scope = scopeOfStored(row);
      return scope === null
        ? []
        : [{ id: row.id, scope, write: { path: row.path, content: row.content }, createdAt: row.createdAt }];
    });
  }

  async settle(executor: Executor, ids: ReadonlyArray<string>, status: 'applied' | 'discarded'): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    await executor
      .update(pendingMemoryWrites)
      .set({ status, decidedAt: sql`now()` })
      .where(inArray(pendingMemoryWrites.id, [...ids]));
  }
}
