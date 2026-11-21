import { describe, expect, it } from 'vitest';
import type { MemoryScope } from '../memory/memory.core';
import { checkWriteAccess, FULL_MEMORY_ACCESS, readableScopes, routineBudgetLimits } from './routine.core';

const scopes: ReadonlyArray<MemoryScope> = [
  { kind: 'org', orgId: 'o' },
  { kind: 'agent', orgId: 'o', agentId: 'a' },
  { kind: 'person', orgId: 'o', agentId: 'a', personId: 'p' },
];

describe('routine memory access', () => {
  it('hides the scopes the routine cannot read', () => {
    expect(readableScopes(scopes, { org: 'none', agent: 'read_only', person: 'read_write' }).map((scope) => scope.kind)).toEqual([
      'agent',
      'person',
    ]);
  });

  it('only writes where the routine has read_write', () => {
    const person = scopes[2] ?? scopes[0];
    expect(person !== undefined && checkWriteAccess(person, { ...FULL_MEMORY_ACCESS, person: 'read_only' })).toEqual({
      ok: false,
      error: { kind: 'writeDenied', scope: 'person', level: 'read_only' },
    });
    expect(person !== undefined && checkWriteAccess(person, FULL_MEMORY_ACCESS).ok).toBe(true);
  });

  it('uses the routine budget as the per-run cap when it declares one', () => {
    const limits = { perRunUsd: 0.25, monthlyUsd: 10, autoReleases: 2 };
    expect(routineBudgetLimits(limits, { budgetUsd: 0.05 }).perRunUsd).toBe(0.05);
    expect(routineBudgetLimits(limits, { budgetUsd: null })).toBe(limits);
    expect(routineBudgetLimits(limits, null)).toBe(limits);
  });
});
