import { Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Executor } from '../db/db.module';
import { pendingMemoryWrites } from '../db/schema';
import type { ExpectedVersion, MemoryScope, VersionedWrite } from './memory.core';
import { scopeOfStored } from './pending-writes.core';
import type { RunId } from '../shared/ids';

export type PendingWrite = Readonly<{ id: string; scope: MemoryScope; write: VersionedWrite }>;

const ABSENT_VERSION = '-infinity';

const expectedOfStored = (row: Readonly<{ expectedUpdatedAt: string | null; createdAt: Date }>): ExpectedVersion =>
  row.expectedUpdatedAt === null
    ? { kind: 'notAfter', at: row.createdAt }
    : row.expectedUpdatedAt === ABSENT_VERSION
      ? { kind: 'absent' }
      : { kind: 'exact', version: row.expectedUpdatedAt };

@Injectable()
export class PendingWritesRepository {
  async insert(
    executor: Executor,
    runId: RunId,
    scope: MemoryScope,
    writes: ReadonlyArray<VersionedWrite>,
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
        expectedUpdatedAt:
          write.expected.kind === 'exact' ? write.expected.version : write.expected.kind === 'absent' ? ABSENT_VERSION : null,
      })),
    );
  }

  async lockPending(executor: Executor, runId: RunId): Promise<ReadonlyArray<PendingWrite>> {
    const rows = await executor
      .select({
        id: pendingMemoryWrites.id,
        orgId: pendingMemoryWrites.orgId,
        scope: pendingMemoryWrites.scope,
        agentId: pendingMemoryWrites.agentId,
        personId: pendingMemoryWrites.personId,
        path: pendingMemoryWrites.path,
        content: pendingMemoryWrites.content,
        expectedUpdatedAt: sql<string | null>`${pendingMemoryWrites.expectedUpdatedAt}::text`,
        createdAt: pendingMemoryWrites.createdAt,
      })
      .from(pendingMemoryWrites)
      .where(and(eq(pendingMemoryWrites.runId, runId), eq(pendingMemoryWrites.status, 'pending')))
      .for('update');
    return rows.flatMap((row) => {
      const scope = scopeOfStored(row);
      return scope === null
        ? []
        : [{ id: row.id, scope, write: { path: row.path, content: row.content, expected: expectedOfStored(row) } }];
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
