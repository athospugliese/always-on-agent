import type { MemoryScope, MemoryWrite } from './memory.core';

export type StoredScope = Readonly<{ orgId: string; scope: string; agentId: string | null; personId: string | null }>;

export const scopeOfStored = (row: StoredScope): MemoryScope | null => {
  if (row.scope === 'org') {
    return { kind: 'org', orgId: row.orgId };
  }
  if (row.scope === 'agent' && row.agentId !== null) {
    return { kind: 'agent', orgId: row.orgId, agentId: row.agentId };
  }
  if (row.scope === 'person' && row.agentId !== null && row.personId !== null) {
    return { kind: 'person', orgId: row.orgId, agentId: row.agentId, personId: row.personId };
  }
  return null;
};

const scopeKey = (scope: MemoryScope): string => JSON.stringify(scope);

export const groupByScope = (
  writes: ReadonlyArray<Readonly<{ scope: MemoryScope; write: MemoryWrite }>>,
): ReadonlyArray<Readonly<{ scope: MemoryScope; writes: ReadonlyArray<MemoryWrite> }>> => {
  const groups = new Map<string, { scope: MemoryScope; writes: MemoryWrite[] }>();
  for (const entry of writes) {
    const key = scopeKey(entry.scope);
    const group = groups.get(key) ?? { scope: entry.scope, writes: [] };
    group.writes.push(entry.write);
    groups.set(key, group);
  }
  return [...groups.values()];
};

export const deliveryWritesTarget = (draftCount: number): 'pending' | 'memory' => (draftCount > 0 ? 'pending' : 'memory');

export type DeliveryEffect = Readonly<{ kind: 'none' }> | Readonly<{ kind: 'apply' }> | Readonly<{ kind: 'discard' }>;

export const planDeliveryEffect = (
  delivery: 'sent' | 'failed',
  fenced: boolean,
  pendingCount: number,
  unsentInRun: number,
): DeliveryEffect => {
  if (!fenced || pendingCount === 0) {
    return { kind: 'none' };
  }
  if (delivery === 'failed') {
    return { kind: 'discard' };
  }
  return unsentInRun === 0 ? { kind: 'apply' } : { kind: 'none' };
};
