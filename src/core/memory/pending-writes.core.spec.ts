import { describe, expect, it } from 'vitest';
import { deliveryWritesTarget, groupByScope, planDeliveryEffect, scopeOfStored } from './pending-writes.core';

describe('scopeOfStored', () => {
  it('rebuilds the memory scope of a stored write', () => {
    expect(scopeOfStored({ orgId: 'o', scope: 'person', agentId: 'a', personId: 'p' })).toEqual({
      kind: 'person',
      orgId: 'o',
      agentId: 'a',
      personId: 'p',
    });
    expect(scopeOfStored({ orgId: 'o', scope: 'agent', agentId: null, personId: null })).toBeNull();
  });
});

describe('groupByScope', () => {
  it('groups writes that go to the same scope', () => {
    const agent = { kind: 'agent' as const, orgId: 'o', agentId: 'a' };
    const org = { kind: 'org' as const, orgId: 'o' };
    const groups = groupByScope([
      { scope: agent, write: { path: 'a.md', content: '1' } },
      { scope: org, write: { path: 'b.md', content: '2' } },
      { scope: agent, write: { path: 'c.md', content: '3' } },
    ]);
    expect(groups).toEqual([
      { scope: agent, writes: [{ path: 'a.md', content: '1' }, { path: 'c.md', content: '3' }] },
      { scope: org, writes: [{ path: 'b.md', content: '2' }] },
    ]);
  });
});

describe('planDeliveryEffect', () => {
  it('applies the writes only when the last message of the run is sent', () => {
    expect(planDeliveryEffect('sent', true, 2, 0)).toEqual({ kind: 'apply' });
    expect(planDeliveryEffect('sent', true, 2, 1)).toEqual({ kind: 'none' });
  });

  it('discards the writes on a definitive failure', () => {
    expect(planDeliveryEffect('failed', true, 2, 1)).toEqual({ kind: 'discard' });
  });

  it('does nothing for a stale lease or a run without pending writes', () => {
    expect(planDeliveryEffect('sent', false, 2, 0)).toEqual({ kind: 'none' });
    expect(planDeliveryEffect('failed', true, 0, 0)).toEqual({ kind: 'none' });
  });
});

describe('deliveryWritesTarget', () => {
  it('waits for delivery only when the run queued messages', () => {
    expect(deliveryWritesTarget(1)).toBe('pending');
    expect(deliveryWritesTarget(0)).toBe('memory');
  });
});
