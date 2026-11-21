import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { memory } from '../db/schema';
import type { MemoryScope, MemoryWrite } from './memory.core';
import type { AgentId, PersonId } from '../shared/ids';

const agentOf = (scope: MemoryScope): AgentId | null => (scope.kind === 'org' ? null : scope.agentId);
const personOf = (scope: MemoryScope): PersonId | null => (scope.kind === 'person' ? scope.personId : null);

const matchesScope = (scope: MemoryScope) => {
  const agentId = agentOf(scope);
  const personId = personOf(scope);
  return and(
    eq(memory.orgId, scope.orgId),
    eq(memory.scope, scope.kind),
    agentId === null ? isNull(memory.agentId) : eq(memory.agentId, agentId),
    personId === null ? isNull(memory.personId) : eq(memory.personId, personId),
  );
};

@Injectable()
export class MemoryRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async load(scope: MemoryScope, paths: ReadonlyArray<string>): Promise<ReadonlyMap<string, string>> {
    const rows = await this.db
      .select({ path: memory.path, content: memory.content })
      .from(memory)
      .where(and(matchesScope(scope), inArray(memory.path, [...paths])));
    return new Map(rows.map((row) => [row.path, row.content]));
  }

  async listPaths(scope: MemoryScope): Promise<ReadonlyArray<string>> {
    const rows = await this.db
      .select({ path: memory.path })
      .from(memory)
      .where(matchesScope(scope))
      .orderBy(asc(memory.path));
    return rows.map((row) => row.path);
  }

  async upsertUnlessNewer(
    executor: Executor,
    scope: MemoryScope,
    write: MemoryWrite,
    since: Date,
    newId: () => string,
  ): Promise<boolean> {
    const written = await executor
      .insert(memory)
      .values({
        id: newId(),
        orgId: scope.orgId,
        scope: scope.kind,
        agentId: agentOf(scope),
        personId: personOf(scope),
        path: write.path,
        content: write.content,
      })
      .onConflictDoUpdate({
        target: [memory.orgId, memory.scope, memory.agentId, memory.personId, memory.path],
        set: { content: sql`excluded.content`, updatedAt: sql`now()` },
        setWhere: lte(memory.updatedAt, since),
      })
      .returning({ id: memory.id });
    return written.length > 0;
  }

  async upsert(
    executor: Executor,
    scope: MemoryScope,
    writes: ReadonlyArray<MemoryWrite>,
    newId: () => string,
  ): Promise<void> {
    if (writes.length === 0) {
      return;
    }
    await executor
      .insert(memory)
      .values(
        writes.map((write) => ({
          id: newId(),
          orgId: scope.orgId,
          scope: scope.kind,
          agentId: agentOf(scope),
          personId: personOf(scope),
          path: write.path,
          content: write.content,
        })),
      )
      .onConflictDoUpdate({
        target: [memory.orgId, memory.scope, memory.agentId, memory.personId, memory.path],
        set: { content: sql`excluded.content`, updatedAt: sql`now()` },
      });
  }
}
