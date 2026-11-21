import { describe, expect, it } from 'vitest';
import { err, ok } from '../../core/shared/result';
import { describeTimerDue, resolveDueAt } from './timers.core';
import { agentIdOf, conversationIdOf, eventIdOf, orgIdOf, personIdOf } from '../../core/shared/ids';

const now = new Date('2026-11-15T20:00:00Z');

describe('resolveDueAt', () => {
  it('adds minutes to now', () => {
    expect(resolveDueAt({ inMinutes: 30, at: null }, now)).toEqual(ok(new Date('2026-11-15T20:30:00Z')));
  });

  it('parses ISO dates with offset and rejects naive dates', () => {
    expect(resolveDueAt({ inMinutes: null, at: '2026-11-16T09:00:00-03:00' }, now)).toEqual(
      ok(new Date('2026-11-16T12:00:00Z')),
    );
    expect(resolveDueAt({ inMinutes: null, at: '2026-11-16T09:00:00' }, now)).toEqual(
      err({ kind: 'invalidDate', value: '2026-11-16T09:00:00' }),
    );
    expect(resolveDueAt({ inMinutes: null, at: null }, now)).toEqual(err({ kind: 'missingWhen' }));
  });
});

describe('describeTimerDue', () => {
  it('reminds the agent of its note and replies where the timer was created', () => {
    const result = describeTimerDue({
      id: eventIdOf('e1'),
      scope: {
        orgId: orgIdOf('org-1'),
        agentId: agentIdOf('agent-1'),
        conversationId: conversationIdOf('conv-1'),
        personId: personIdOf('person-1'),
      },
      source: 'timer',
      sourceId: 't1:2026',
      kind: 'timer.due',
      schemaVersion: 2,
      payload: {
        timerId: 't1',
        timerKind: 'followup',
        dueAt: '2026-11-15T21:00:00.000Z',
        note: 'perguntar do deploy',
        replyTo: { channel: 'discord', address: 'c1' },
      },
      attempts: 1,
      controlIntent: null,
      createdAt: now,
    });
    expect(result).toEqual(
      ok({
        text: 'followup t1 venceu (previsto para 2026-11-15T21:00:00.000Z). Nota que você deixou: "perguntar do deploy". Cumpra a nota; se não houver nada útil a dizer, fique em silêncio.',
        replyTo: { channel: 'discord', address: 'c1' },
      }),
    );
  });
});
