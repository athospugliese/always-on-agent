import type { MemoryScope } from './memory.core';
import type { AgentId, OrgId, PersonId } from '../shared/ids';

export type StoredScope = Readonly<{ orgId: OrgId; scope: string; agentId: AgentId | null; personId: PersonId | null }>;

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

export type DeliveryWritesTarget = 'pending' | 'memory' | 'carry' | 'drop';

export const deliveryWritesTarget = (
  agentDraftCount: number,
  outcome: 'sent' | 'silent' | 'deferred' | 'paused' | 'stopped' | 'retry' | 'failed',
): DeliveryWritesTarget => {
  switch (outcome) {
    case 'deferred':
      return 'carry';
    case 'paused':
    case 'stopped':
    case 'retry':
    case 'failed':
      return 'drop';
    case 'sent':
    case 'silent':
      return agentDraftCount > 0 ? 'pending' : 'memory';
  }
};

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
