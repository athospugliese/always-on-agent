import { describe, expect, it } from 'vitest';
import type { InboxEvent } from '../inbox/inbox.types';
import { initiatorOf, routineOccurrenceOf } from './run-record.core';

const routineId = '11111111-1111-4111-8111-111111111111';

const event = (kind: string, personId: string | null, payload: unknown = {}): InboxEvent => ({
  id: `${kind}-${personId ?? 'none'}`,
  scope: { orgId: 'o', agentId: 'a', conversationId: 'c', personId },
  source: 'test',
  sourceId: 's',
  kind,
  schemaVersion: 2,
  payload,
  attempts: 0,
  controlIntent: null,
  createdAt: new Date('2026-11-21T10:00:00Z'),
});

describe('initiatorOf', () => {
  it('credits the person who wrote or decided', () => {
    expect(initiatorOf([event('timer.due', null), event('message.received', 'p1')])).toEqual({ kind: 'person', id: 'p1' });
    expect(initiatorOf([event('approval.decided', 'p2')])).toEqual({ kind: 'person', id: 'p2' });
  });

  it('credits the routine of a routine timer', () => {
    const due = event('timer.due', 'owner', { routineId, dueAt: '2026-11-21T09:00:00.000Z' });
    expect(initiatorOf([due])).toEqual({ kind: 'routine', id: routineId });
  });

  it('falls back to the system for plain timers and delivery failures', () => {
    expect(initiatorOf([event('timer.due', null, { timerId: 't' })])).toEqual({ kind: 'system', id: null });
    expect(initiatorOf([event('outbox.failed', null)])).toEqual({ kind: 'system', id: null });
  });
});

describe('routineOccurrenceOf', () => {
  it('reads the routine and the due time of the occurrence', () => {
    const due = event('timer.due', null, { routineId, dueAt: '2026-11-21T09:00:00.000Z' });
    expect(routineOccurrenceOf([due])).toEqual({ routineId, dueAt: new Date('2026-11-21T09:00:00.000Z') });
    expect(routineOccurrenceOf([event('message.received', 'p1')])).toBeNull();
  });
});
