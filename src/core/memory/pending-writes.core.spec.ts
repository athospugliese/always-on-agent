import { describe, expect, it } from 'vitest';
import { deliveryWritesTarget, planDeliveryEffect, scopeOfStored } from './pending-writes.core';
import { agentIdOf, orgIdOf, personIdOf } from '../shared/ids';

describe('scopeOfStored', () => {
  it('rebuilds the memory scope of a stored write', () => {
    expect(scopeOfStored({ orgId: orgIdOf('o'), scope: 'person', agentId: agentIdOf('a'), personId: personIdOf('p') })).toEqual({
      kind: 'person',
      orgId: 'o',
      agentId: 'a',
      personId: 'p',
    });
    expect(scopeOfStored({ orgId: orgIdOf('o'), scope: 'agent', agentId: null, personId: null })).toBeNull();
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
    expect(deliveryWritesTarget(1, 'sent')).toBe('pending');
    expect(deliveryWritesTarget(0, 'silent')).toBe('memory');
  });

  it('keeps the writes of a deferred run for the resume and drops them when the run did not finish', () => {
    expect(deliveryWritesTarget(1, 'deferred')).toBe('carry');
    expect(deliveryWritesTarget(0, 'paused')).toBe('drop');
    expect(deliveryWritesTarget(2, 'stopped')).toBe('drop');
  });
});
