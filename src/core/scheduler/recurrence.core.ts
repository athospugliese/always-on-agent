import { RRule, type Options } from 'rrule';
import { err, ok, type Result } from '../shared/result';

export type RecurrenceError =
  | Readonly<{ kind: 'invalidTimezone'; timezone: string }>
  | Readonly<{ kind: 'invalidRrule'; rrule: string; reason: string }>
  | Readonly<{ kind: 'unsupportedFrequency'; rrule: string }>;

const ALLOWED_FREQUENCIES: ReadonlySet<number> = new Set([RRule.DAILY, RRule.WEEKLY, RRule.MONTHLY]);

const wallParts = (instant: Date, timezone: string): Readonly<Record<string, number>> =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(instant)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );

export const toWallTime = (instant: Date, timezone: string): Date => {
  const parts = wallParts(instant, timezone);
  return new Date(
    Date.UTC(
      parts.year ?? 1970,
      (parts.month ?? 1) - 1,
      parts.day ?? 1,
      parts.hour ?? 0,
      parts.minute ?? 0,
      parts.second ?? 0,
    ),
  );
};

const HALF_DAY_MS = 12 * 60 * 60 * 1000;

export const fromWallTime = (wall: Date, timezone: string): Date => {
  const offsetAt = (instant: number): number => toWallTime(new Date(instant), timezone).getTime() - instant;
  const wallMs = wall.getTime();
  const offsetBefore = offsetAt(wallMs - HALF_DAY_MS);
  const offsetAfter = offsetAt(wallMs + HALF_DAY_MS);
  const matching = [wallMs - offsetBefore, wallMs - offsetAfter]
    .filter((instant) => toWallTime(new Date(instant), timezone).getTime() === wallMs)
    .sort((left, right) => left - right);
  return new Date(matching[0] ?? wallMs - offsetBefore);
};

export const validateTimezone = (timezone: string): Result<string, RecurrenceError> => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return ok(timezone);
  } catch {
    return err({ kind: 'invalidTimezone', timezone });
  }
};

export const parseRecurrence = (rrule: string): Result<Partial<Options>, RecurrenceError> => {
  try {
    const options = RRule.parseString(rrule.replace(/^RRULE:/i, ''));
    if (options.freq === undefined || !ALLOWED_FREQUENCIES.has(options.freq)) {
      return err({ kind: 'unsupportedFrequency', rrule });
    }
    if (options.byhour === undefined || options.byminute === undefined) {
      return err({ kind: 'invalidRrule', rrule, reason: 'informe BYHOUR e BYMINUTE' });
    }
    if (options.dtstart !== undefined || options.tzid !== undefined) {
      return err({ kind: 'invalidRrule', rrule, reason: 'DTSTART e TZID não são aceitos; use o campo timezone' });
    }
    return ok({ ...options, bysecond: options.bysecond ?? 0 });
  } catch (error: unknown) {
    return err({ kind: 'invalidRrule', rrule, reason: error instanceof Error ? error.message : String(error) });
  }
};

export const nextOccurrence = (
  rrule: string,
  timezone: string,
  anchor: Date,
  after: Date,
): Result<Date | null, RecurrenceError> => {
  const zone = validateTimezone(timezone);
  if (!zone.ok) {
    return zone;
  }
  const options = parseRecurrence(rrule);
  if (!options.ok) {
    return options;
  }
  const rule = new RRule({ ...options.value, dtstart: toWallTime(anchor, timezone) });
  const next = rule.after(toWallTime(after, timezone), false);
  return ok(next === null ? null : fromWallTime(next, timezone));
};

export const describeRecurrenceError = (error: RecurrenceError): string => {
  switch (error.kind) {
    case 'invalidTimezone':
      return `Timezone inválido: ${error.timezone}. Use um nome IANA, como America/Sao_Paulo.`;
    case 'invalidRrule':
      return `RRULE inválida (${error.rrule}): ${error.reason}.`;
    case 'unsupportedFrequency':
      return `Frequência não suportada em ${error.rrule}. Use FREQ=DAILY, WEEKLY ou MONTHLY.`;
  }
};

export const occurrencesBetween = (
  rrule: string,
  timezone: string,
  anchor: Date,
  from: Date,
  to: Date,
): Result<ReadonlyArray<Date>, RecurrenceError> => {
  const zone = validateTimezone(timezone);
  if (!zone.ok) {
    return zone;
  }
  const options = parseRecurrence(rrule);
  if (!options.ok) {
    return options;
  }
  if (to.getTime() < from.getTime()) {
    return ok([]);
  }
  const rule = new RRule({ ...options.value, dtstart: toWallTime(anchor, timezone) });
  return ok(rule.between(toWallTime(from, timezone), toWallTime(to, timezone), true).map((wall) => fromWallTime(wall, timezone)));
};
