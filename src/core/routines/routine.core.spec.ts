import { describe, expect, it } from 'vitest';
import type { MemoryScope } from '../memory/memory.core';
import {
  checkWriteAccess,
  FULL_MEMORY_ACCESS,
  missingRequiredFiles,
  outsideRoutineScope,
  routineScopeOf,
  readableScopes,
  requiredMemoryNotice,
  routineBudgetLimits,
} from './routine.core';
import { agentIdOf, orgIdOf, personIdOf } from '../shared/ids';

const scopes: ReadonlyArray<MemoryScope> = [
  { kind: 'org', orgId: orgIdOf('o') },
  { kind: 'agent', orgId: orgIdOf('o'), agentId: agentIdOf('a') },
  { kind: 'person', orgId: orgIdOf('o'), agentId: agentIdOf('a'), personId: personIdOf('p') },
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

  it('uses the routine cap as the per-run cap, with no automatic releases', () => {
    const limits = { perRunUsd: 0.25, monthlyUsd: 10, autoReleases: 2 };
    expect(routineBudgetLimits(limits, 0.05)).toEqual({ ...limits, perRunUsd: 0.05, autoReleases: 0, capReason: 'routine_budget' });
    expect(routineBudgetLimits(limits, null)).toBe(limits);
  });
});

describe('missingRequiredFiles', () => {
  const required = [
    { scope: 'person' as const, path: 'profile.md' },
    { scope: 'agent' as const, path: 'notes/fontes.md' },
  ];

  it('flags files that are absent or empty', () => {
    const loaded = new Map([
      ['person:profile.md', '   '],
      ['agent:notes/fontes.md', 'hn, discord'],
    ]);
    expect(missingRequiredFiles(required, loaded)).toEqual([{ scope: 'person', path: 'profile.md' }]);
    expect(missingRequiredFiles(required, new Map())).toEqual(required);
  });

  it('tells the owner which files to fix', () => {
    expect(requiredMemoryNotice('bom-dia', [{ scope: 'person', path: 'profile.md' }])).toContain('person:profile.md');
  });
});

describe('routine scope', () => {
  const routine = {
    allowedTools: ['send', 'webhook_post'],
    allowedDestinations: ['webhook:anuncios', 'default'],
    replyTo: { channel: 'discord', address: 'chan-routine' },
  };
  const scope = routineScopeOf(routine, { channel: 'discord', address: 'owner-dm' });

  it('allows the reply target, the declared destinations and the default target', () => {
    expect(scope.allowedDestinations).toEqual(['discord:chan-routine', 'webhook:anuncios', 'discord:owner-dm']);
  });

  it('asks for approval for a tool or a destination outside the scope', () => {
    expect(outsideRoutineScope({ toolName: 'send', destination: 'discord:chan-routine' }, scope)).toBe(false);
    expect(outsideRoutineScope({ toolName: 'webhook_post', destination: 'webhook:outro' }, scope)).toBe(true);
    expect(outsideRoutineScope({ toolName: 'memory_write', destination: null }, scope)).toBe(true);
  });

  it('drops the default destination when there is no default target', () => {
    expect(routineScopeOf(routine, null).allowedDestinations).toEqual(['discord:chan-routine', 'webhook:anuncios']);
  });
});
