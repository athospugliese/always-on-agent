import { describe, expect, it } from 'vitest';
import { err } from '../shared/result';
import { applyTimerOps, planCancel, planFollowup, planSchedule, planTimerFire, type Timer, type TimerScope } from './scheduler.core';

const now = new Date('2026-11-15T20:00:00Z');
const replyTo = { channel: 'discord', address: 'c1' };
const scope: TimerScope = { id: 't1', scope: { orgId: 'org-1', agentId: 'agent-1', conversationId: 'conv-1', personId: 'person-1' }, now, replyTo, activeCount: 0 };

const followup: Timer = {
  id: 't1',
  scope: { orgId: 'org-1', agentId: 'agent-1', conversationId: 'conv-1', personId: 'person-1' },
  kind: 'followup',
  dueAt: new Date('2026-11-15T21:00:00Z'),
  rrule: null,
  timezone: null,
  payload: { note: 'perguntar do deploy', replyTo },
  createdAt: now,
};

const schedule: Timer = {
  ...followup,
  id: 's1',
  kind: 'schedule',
  dueAt: new Date('2026-11-16T11:00:00Z'),
  rrule: 'FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0',
  timezone: 'America/Sao_Paulo',
  payload: { note: 'digest', replyTo },
};

describe('planTimerFire', () => {
  it('emits an idempotent timer.due event and finishes a follow-up', () => {
    const fire = planTimerFire(followup, new Date('2026-11-15T21:00:05Z'));
    expect(fire.event).toEqual({
      scope: { orgId: 'org-1', agentId: 'agent-1', conversationId: 'conv-1', personId: 'person-1' },
      source: 'timer',
      sourceId: 't1:2026-11-15T21:00:00.000Z',
      kind: 'timer.due',
      schemaVersion: 2,
      payload: {
        timerId: 't1',
        timerKind: 'followup',
        dueAt: '2026-11-15T21:00:00.000Z',
        note: 'perguntar do deploy',
        replyTo,
      },
    });
    expect(fire.update).toEqual({ kind: 'done' });
  });

  it('advances a schedule to the next local occurrence', () => {
    const fire = planTimerFire(schedule, new Date('2026-11-16T11:00:02Z'));
    expect(fire.update).toEqual({ kind: 'advance', dueAt: new Date('2026-11-17T11:00:00Z') });
  });

  it('skips missed occurrences after downtime', () => {
    const fire = planTimerFire(schedule, new Date('2026-11-18T15:00:00Z'));
    expect(fire.update).toEqual({ kind: 'advance', dueAt: new Date('2026-11-19T11:00:00Z') });
  });

  it('cancels a schedule whose rule became invalid', () => {
    expect(planTimerFire({ ...schedule, rrule: 'FREQ=MINUTELY' }, now).update.kind).toBe('cancelled');
  });
});

describe('planFollowup and planSchedule', () => {
  it('creates a follow-up carrying the reply target', () => {
    const result = planFollowup({ note: ' perguntar ', dueAt: new Date('2026-11-15T21:00:00Z') }, scope);
    expect(result.ok && result.value).toMatchObject({ kind: 'followup', payload: { note: 'perguntar', replyTo } });
  });

  it('rejects follow-ups too soon, empty notes and over the limit', () => {
    expect(planFollowup({ note: 'x', dueAt: new Date('2026-11-15T20:00:30Z') }, scope)).toEqual(
      err({ kind: 'tooSoon', minimumMs: 60_000 }),
    );
    expect(planFollowup({ note: '  ', dueAt: new Date('2026-11-16T00:00:00Z') }, scope)).toEqual(
      err({ kind: 'emptyNote' }),
    );
    expect(planFollowup({ note: 'x', dueAt: new Date('2026-11-16T00:00:00Z') }, { ...scope, activeCount: 50 }).ok).toBe(
      false,
    );
  });

  it('computes the first due date of a schedule', () => {
    const result = planSchedule(
      { note: 'digest', rrule: 'RRULE:FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0', timezone: 'America/Sao_Paulo' },
      scope,
    );
    expect(result.ok && result.value.dueAt.toISOString()).toBe('2026-11-16T11:00:00.000Z');
    expect(result.ok && result.value.rrule).toBe('FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0');
  });

  it('reports invalid recurrence', () => {
    expect(planSchedule({ note: 'x', rrule: 'FREQ=HOURLY', timezone: 'America/Sao_Paulo' }, scope).ok).toBe(false);
  });
});

describe('timer ops', () => {
  it('applies staged creates and cancels', () => {
    const merged = applyTimerOps([followup], [{ kind: 'create', timer: schedule }, { kind: 'cancel', timerId: 't1' }]);
    expect(merged.map((timer) => timer.id)).toEqual(['s1']);
  });

  it('cancels only active timers', () => {
    expect(planCancel('t1', [followup])).toEqual({ ok: true, value: { kind: 'cancel', timerId: 't1' } });
    expect(planCancel('x', [followup])).toEqual(err({ kind: 'notFound', timerId: 'x' }));
  });
});
