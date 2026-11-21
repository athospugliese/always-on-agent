import { occurrencesBetween } from '../scheduler/recurrence.core';

export const HEARTBEAT_LOOKBACK_MS = 24 * 60 * 60 * 1000;

export type HeartbeatWindow = Readonly<{ from: Date; to: Date }>;

export const heartbeatWindow = (since: Date, now: Date, graceMs: number): HeartbeatWindow => ({
  from: new Date(Math.max(since.getTime(), now.getTime() - HEARTBEAT_LOOKBACK_MS)),
  to: new Date(now.getTime() - graceMs),
});

export const dueOccurrences = (
  schedule: Readonly<{ rrule: string; timezone: string; anchor: Date }>,
  window: HeartbeatWindow,
): ReadonlyArray<Date> => {
  const occurrences = occurrencesBetween(schedule.rrule, schedule.timezone, schedule.anchor, window.from, window.to);
  return occurrences.ok ? occurrences.value.filter((occurrence) => occurrence.getTime() > window.from.getTime()) : [];
};

export const missedOccurrences = (
  due: ReadonlyArray<Date>,
  recorded: ReadonlySet<number>,
  alerted: ReadonlySet<number>,
): ReadonlyArray<Date> => due.filter((occurrence) => !recorded.has(occurrence.getTime()) && !alerted.has(occurrence.getTime()));

export const missedRoutineAlert = (slug: string, occurrence: Date, timezone: string): string =>
  `A rotina ${slug} devia ter rodado em ${occurrence.toLocaleString('pt-BR', { timeZone: timezone })} (${timezone}) e não registrou nenhuma run. Confira se a app, o agente ou a rotina estão pausados.`;
