import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { memory } from '../db/schema';
import { sourcesOf, type MemoryScope, type MemoryScopeKind, type MemorySource, type MemoryWrite, type VersionedFile, type VersionedWrite } from './memory.core';
import { titleOf, type MemoryHit } from './search.core';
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

  async search(scopes: ReadonlyArray<MemoryScope>, query: string, limit: number): Promise<ReadonlyArray<MemoryHit>> {
    if (scopes.length === 0) {
      return [];
    }
    const tsQuery = sql`websearch_to_tsquery('simple', ${query})`;
    const inScopes = or(...scopes.map(matchesScope));
    const rows = await this.db
      .select({
        scope: memory.scope,
        path: memory.path,
        content: memory.content,
        updatedAt: memory.updatedAt,
        snippet:
          query === ''
            ? sql<string>`''`
            : sql<string>`ts_headline('simple', ${memory.content}, ${tsQuery}, 'MaxWords=25, MinWords=8, MaxFragments=1')`,
      })
      .from(memory)
      .where(query === '' ? inScopes : and(inScopes, sql`${memory.search} @@ ${tsQuery}`))
      .orderBy(query === '' ? asc(memory.path) : desc(sql`ts_rank(${memory.search}, ${tsQuery})`))
      .limit(limit);
    return rows.map((row) => ({
      scope: row.scope as MemoryScopeKind,
      path: row.path,
      title: titleOf(row.content),
      updatedAt: row.updatedAt,
      bytes: Buffer.byteLength(row.content),
      snippet: row.snippet,
    }));
  }

  async filesOf(scope: MemoryScope): Promise<ReadonlyArray<Readonly<{ path: string; content: string; updatedAt: Date }>>> {
    return this.db
      .select({ path: memory.path, content: memory.content, updatedAt: memory.updatedAt })
      .from(memory)
      .where(matchesScope(scope))
      .orderBy(asc(memory.path));
  }

  async loadVersioned(scope: MemoryScope, paths: ReadonlyArray<string>): Promise<ReadonlyMap<string, VersionedFile>> {
    const rows = await this.db
      .select({ path: memory.path, content: memory.content, version: sql<string>`${memory.updatedAt}::text` })
      .from(memory)
      .where(and(matchesScope(scope), inArray(memory.path, [...paths])));
    return new Map(rows.map((row) => [row.path, { content: row.content, version: row.version }]));
  }

  async writeGuarded(
    executor: Executor,
    scope: MemoryScope,
    write: VersionedWrite,
    newId: () => string,
    sources: ReadonlyArray<MemorySource> = [],
  ): Promise<boolean> {
    const { expected } = write;
    switch (expected.kind) {
      case 'exact': {
        const updated = await executor
          .update(memory)
          .set({ content: write.content, sources: [...sources], updatedAt: sql`now()` })
          .where(
            and(
              matchesScope(scope),
              eq(memory.path, write.path),
              sql`${memory.updatedAt} = ${expected.version}::timestamptz`,
            ),
          )
          .returning({ id: memory.id });
        return updated.length > 0;
      }
      case 'absent': {
        const inserted = await executor
          .insert(memory)
          .values({ ...this.rowOf(scope, write, newId), sources: [...sources] })
          .onConflictDoNothing()
          .returning({ id: memory.id });
        return inserted.length > 0;
      }
      case 'notAfter': {
        const written = await executor
          .insert(memory)
          .values({ ...this.rowOf(scope, write, newId), sources: [...sources] })
          .onConflictDoUpdate({
            target: [memory.orgId, memory.scope, memory.agentId, memory.personId, memory.path],
            set: { content: sql`excluded.content`, sources: sql`excluded.sources`, updatedAt: sql`now()` },
            setWhere: lte(memory.updatedAt, expected.at),
          })
          .returning({ id: memory.id });
        return written.length > 0;
      }
    }
  }

  async writeAllGuarded(
    executor: Executor,
    scope: MemoryScope,
    writes: ReadonlyArray<VersionedWrite>,
    newId: () => string,
    sessionId: string | null = null,
  ): Promise<ReadonlyArray<string>> {
    const conflicts: string[] = [];
    for (const write of writes) {
      const sources = sessionId === null ? [] : sourcesOf(write.content, sessionId);
      if (!(await this.writeGuarded(executor, scope, write, newId, sources))) {
        conflicts.push(write.path);
      }
    }
    return conflicts;
  }

  private rowOf(scope: MemoryScope, write: MemoryWrite, newId: () => string) {
    return {
      id: newId(),
      orgId: scope.orgId,
      scope: scope.kind,
      agentId: agentOf(scope),
      personId: personOf(scope),
      path: write.path,
      content: write.content,
    };
  }
}
