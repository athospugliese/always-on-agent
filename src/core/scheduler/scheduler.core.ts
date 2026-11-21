import { CURRENT_SCHEMA_VERSION, type EventScope, type NewEvent, type ReplyTarget } from '../inbox/inbox.types';
import { err, ok, type Result } from '../shared/result';
import { describeRecurrenceError, nextOccurrence, parseRecurrence, validateTimezone } from './recurrence.core';

export const TIMER_SOURCE = 'timer';
export const TIMER_DUE = 'timer.due';
export const MIN_FOLLOWUP_DELAY_MS = 60_000;
export const MAX_ACTIVE_TIMERS = 50;

export type TimerKind = 'followup' | 'schedule';

export type TimerPayload = Readonly<{ note: string; replyTo: ReplyTarget | null }>;

export type Timer = Readonly<{
  id: string;
  scope: EventScope;
  kind: TimerKind;
  dueAt: Date;
  rrule: string | null;
  timezone: string | null;
  payload: TimerPayload;
  createdAt: Date;
}>;

export type TimerOp = Readonly<{ kind: 'create'; timer: Timer }> | Readonly<{ kind: 'cancel'; timerId: string }>;

export type TimerUpdate =
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'advance'; dueAt: Date }>
  | Readonly<{ kind: 'cancelled'; reason: string }>;

export type TimerFire = Readonly<{ event: NewEvent; update: TimerUpdate }>;

export type TimerDuePayload = Readonly<{
  timerId: string;
  timerKind: TimerKind;
  dueAt: string;
  note: string;
  replyTo: ReplyTarget | null;
}>;

export type TimerError =
  | Readonly<{ kind: 'emptyNote' }>
  | Readonly<{ kind: 'tooSoon'; minimumMs: number }>
  | Readonly<{ kind: 'tooManyTimers'; limit: number }>
  | Readonly<{ kind: 'neverFires' }>
  | Readonly<{ kind: 'notFound'; timerId: string }>
  | Readonly<{ kind: 'recurrence'; message: string }>;

export const timerSourceId = (timer: Pick<Timer, 'id' | 'dueAt'>): string => `${timer.id}:${timer.dueAt.toISOString()}`;

export const planTimerFire = (timer: Timer, now: Date): TimerFire => {
  const payload: TimerDuePayload = {
    timerId: timer.id,
    timerKind: timer.kind,
    dueAt: timer.dueAt.toISOString(),
    note: timer.payload.note,
    replyTo: timer.payload.replyTo,
  };
  const event: NewEvent = {
    scope: timer.scope,
    source: TIMER_SOURCE,
    sourceId: timerSourceId(timer),
    kind: TIMER_DUE,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    payload,
  };
  if (timer.kind === 'followup' || timer.rrule === null || timer.timezone === null) {
    return { event, update: { kind: 'done' } };
  }
  const after = now.getTime() > timer.dueAt.getTime() ? now : timer.dueAt;
  const next = nextOccurrence(timer.rrule, timer.timezone, timer.createdAt, after);
  if (!next.ok) {
    return { event, update: { kind: 'cancelled', reason: describeRecurrenceError(next.error) } };
  }
  return { event, update: next.value === null ? { kind: 'done' } : { kind: 'advance', dueAt: next.value } };
};

export const applyTimerOps = (active: ReadonlyArray<Timer>, ops: ReadonlyArray<TimerOp>): ReadonlyArray<Timer> =>
  ops.reduce<ReadonlyArray<Timer>>((timers, op) => {
    switch (op.kind) {
      case 'create':
        return [...timers, op.timer];
      case 'cancel':
        return timers.filter((timer) => timer.id !== op.timerId);
    }
  }, active);

export type FollowupRequest = Readonly<{ note: string; dueAt: Date }>;
export type ScheduleRequest = Readonly<{ note: string; rrule: string; timezone: string }>;

export type TimerScope = Readonly<{
  id: string;
  scope: EventScope;
  now: Date;
  replyTo: ReplyTarget | null;
  activeCount: number;
}>;

const validateCommon = (note: string, scope: TimerScope): Result<string, TimerError> => {
  const trimmed = note.trim();
  if (trimmed.length === 0) {
    return err({ kind: 'emptyNote' });
  }
  if (scope.activeCount >= MAX_ACTIVE_TIMERS) {
    return err({ kind: 'tooManyTimers', limit: MAX_ACTIVE_TIMERS });
  }
  return ok(trimmed);
};

export const planFollowup = (request: FollowupRequest, scope: TimerScope): Result<Timer, TimerError> => {
  const note = validateCommon(request.note, scope);
  if (!note.ok) {
    return note;
  }
  if (request.dueAt.getTime() - scope.now.getTime() < MIN_FOLLOWUP_DELAY_MS) {
    return err({ kind: 'tooSoon', minimumMs: MIN_FOLLOWUP_DELAY_MS });
  }
  return ok({
    id: scope.id,
    scope: scope.scope,
    kind: 'followup',
    dueAt: request.dueAt,
    rrule: null,
    timezone: null,
    payload: { note: note.value, replyTo: scope.replyTo },
    createdAt: scope.now,
  });
};

export const planSchedule = (request: ScheduleRequest, scope: TimerScope): Result<Timer, TimerError> => {
  const note = validateCommon(request.note, scope);
  if (!note.ok) {
    return note;
  }
  const zone = validateTimezone(request.timezone);
  const parsed = zone.ok ? parseRecurrence(request.rrule) : zone;
  if (!parsed.ok) {
    return err({ kind: 'recurrence', message: describeRecurrenceError(parsed.error) });
  }
  const first = nextOccurrence(request.rrule, request.timezone, scope.now, scope.now);
  if (!first.ok) {
    return err({ kind: 'recurrence', message: describeRecurrenceError(first.error) });
  }
  if (first.value === null) {
    return err({ kind: 'neverFires' });
  }
  return ok({
    id: scope.id,
    scope: scope.scope,
    kind: 'schedule',
    dueAt: first.value,
    rrule: request.rrule.replace(/^RRULE:/i, ''),
    timezone: request.timezone,
    payload: { note: note.value, replyTo: scope.replyTo },
    createdAt: scope.now,
  });
};

export const planCancel = (timerId: string, active: ReadonlyArray<Timer>): Result<TimerOp, TimerError> =>
  active.some((timer) => timer.id === timerId) ? ok({ kind: 'cancel', timerId }) : err({ kind: 'notFound', timerId });

export const describeTimerError = (error: TimerError): string => {
  switch (error.kind) {
    case 'emptyNote':
      return 'Informe uma nota dizendo o que fazer quando o timer vencer.';
    case 'tooSoon':
      return `O follow-up precisa ser pelo menos ${String(error.minimumMs / 60_000)} min no futuro.`;
    case 'tooManyTimers':
      return `Limite de ${String(error.limit)} timers ativos atingido. Cancele algum antes.`;
    case 'neverFires':
      return 'A regra nunca dispara no futuro.';
    case 'notFound':
      return `Timer ${error.timerId} não encontrado entre os ativos.`;
    case 'recurrence':
      return error.message;
  }
};

export const describeTimer = (timer: Timer, timezone: string): string =>
  [
    `id=${timer.id}`,
    timer.kind,
    `próximo=${timer.dueAt.toLocaleString('pt-BR', { timeZone: timer.timezone ?? timezone })}`,
    ...(timer.rrule === null ? [] : [`rrule=${timer.rrule}`, `tz=${timer.timezone ?? ''}`]),
    `nota=${JSON.stringify(timer.payload.note)}`,
  ].join(' | ');
