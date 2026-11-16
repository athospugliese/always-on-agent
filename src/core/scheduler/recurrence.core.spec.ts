import { describe, expect, it } from 'vitest';
import { fromWallTime, nextOccurrence, parseRecurrence, toWallTime, validateTimezone } from './recurrence.core';

const SP = 'America/Sao_Paulo';

describe('wall time conversion', () => {
  it('round trips São Paulo (UTC-3)', () => {
    const instant = new Date('2026-11-15T20:00:00Z');
    expect(toWallTime(instant, SP).toISOString()).toBe('2026-11-15T17:00:00.000Z');
    expect(fromWallTime(new Date('2026-11-16T08:00:00Z'), SP).toISOString()).toBe('2026-11-16T11:00:00.000Z');
  });

  it('moves a time in the spring-forward gap to the first valid instant', () => {
    expect(fromWallTime(new Date('2026-03-08T02:30:00Z'), 'America/New_York').toISOString()).toBe('2026-03-08T07:30:00.000Z');
  });

  it('picks the first occurrence of an ambiguous fall-back time', () => {
    expect(fromWallTime(new Date('2026-11-01T01:30:00Z'), 'America/New_York').toISOString()).toBe('2026-11-01T05:30:00.000Z');
  });

  it('handles a zone with daylight saving', () => {
    expect(fromWallTime(new Date('2026-07-01T09:00:00Z'), 'Europe/Lisbon').toISOString()).toBe('2026-07-01T08:00:00.000Z');
    expect(fromWallTime(new Date('2026-01-01T09:00:00Z'), 'Europe/Lisbon').toISOString()).toBe('2026-01-01T09:00:00.000Z');
  });
});

describe('nextOccurrence', () => {
  it('returns the next 08:00 local time as UTC', () => {
    const result = nextOccurrence(
      'FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0',
      SP,
      new Date('2026-11-15T12:00:00Z'),
      new Date('2026-11-15T20:00:00Z'),
    );
    expect(result.ok && result.value?.toISOString()).toBe('2026-11-16T11:00:00.000Z');
  });

  it('respects weekdays', () => {
    const result = nextOccurrence(
      'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=30;BYSECOND=0',
      SP,
      new Date('2026-11-15T12:00:00Z'),
      new Date('2026-11-15T20:00:00Z'),
    );
    expect(result.ok && result.value?.toISOString()).toBe('2026-11-16T12:30:00.000Z');
  });

  it('returns null when the rule is exhausted', () => {
    const result = nextOccurrence(
      'FREQ=DAILY;COUNT=1;BYHOUR=8;BYMINUTE=0;BYSECOND=0',
      SP,
      new Date('2026-11-15T12:00:00Z'),
      new Date('2026-11-17T00:00:00Z'),
    );
    expect(result).toEqual({ ok: true, value: null });
  });
});

describe('validation', () => {
  it('rejects sub-daily frequencies, DTSTART and bad zones', () => {
    expect(parseRecurrence('FREQ=MINUTELY').ok).toBe(false);
    expect(parseRecurrence('FREQ=DAILY').ok).toBe(false);
    expect(parseRecurrence('FREQ=DAILY;BYHOUR=8;BYMINUTE=0').ok).toBe(true);
    expect(parseRecurrence('FREQ=DAILY;DTSTART=20260101T000000Z').ok).toBe(false);
    expect(parseRecurrence('garbage').ok).toBe(false);
    expect(validateTimezone('Mars/Base').ok).toBe(false);
    expect(validateTimezone(SP).ok).toBe(true);
  });
});
