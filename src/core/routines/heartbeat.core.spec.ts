import { describe, expect, it } from 'vitest';
import { dueOccurrences, heartbeatWindow, missedOccurrences, missedRoutineAlert } from './heartbeat.core';

const now = new Date('2026-11-21T12:00:00Z');

describe('heartbeatWindow', () => {
  it('looks back at most a day, never before the routine changed, and stops at the grace', () => {
    expect(heartbeatWindow(new Date('2026-01-01T00:00:00Z'), now, 900_000)).toEqual({
      from: new Date('2026-11-20T12:00:00Z'),
      to: new Date('2026-11-21T11:45:00Z'),
    });
    expect(heartbeatWindow(new Date('2026-11-21T09:00:00Z'), now, 900_000).from).toEqual(new Date('2026-11-21T09:00:00Z'));
  });
});

describe('dueOccurrences', () => {
  const schedule = { rrule: 'FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0', timezone: 'America/Sao_Paulo', anchor: new Date('2026-11-01T00:00:00Z') };

  it('lists the occurrences inside the window in the routine timezone', () => {
    expect(dueOccurrences(schedule, heartbeatWindow(new Date('2026-01-01T00:00:00Z'), now, 900_000))).toEqual([
      new Date('2026-11-21T11:00:00Z'),
    ]);
  });

  it('ignores an occurrence still inside the grace period', () => {
    expect(dueOccurrences(schedule, heartbeatWindow(new Date('2026-01-01T00:00:00Z'), new Date('2026-11-21T11:10:00Z'), 900_000))).toEqual([]);
  });
});

describe('missedOccurrences', () => {
  it('keeps only occurrences without a run and without an alert', () => {
    const a = new Date('2026-11-20T11:00:00Z');
    const b = new Date('2026-11-21T11:00:00Z');
    const c = new Date('2026-11-22T11:00:00Z');
    expect(missedOccurrences([a, b, c], new Set([a.getTime()]), new Set([c.getTime()]))).toEqual([b]);
  });
});

describe('missedRoutineAlert', () => {
  it('names the routine and the local time it should have run', () => {
    expect(missedRoutineAlert('bom-dia', new Date('2026-11-21T11:00:00Z'), 'America/Sao_Paulo')).toContain('21/11/2026, 08:00:00');
  });
});
