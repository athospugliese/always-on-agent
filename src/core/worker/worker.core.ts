import type { OutboxDraft } from '../outbox/outbox.core';

export type RunFailureKind =
  | 'invalidInput'
  | 'maxTurns'
  | 'modelBehavior'
  | 'modelTimeout'
  | 'modelRefusal'
  | 'guardrail'
  | 'configuration'
  | 'unexpected';

export type RunOutcome =
  | Readonly<{ kind: 'completed'; drafts: ReadonlyArray<OutboxDraft> }>
  | Readonly<{ kind: 'failed'; failure: RunFailureKind; reason: string }>;

export type RunPlan =
  | Readonly<{ kind: 'commit'; drafts: ReadonlyArray<OutboxDraft>; eventStatus: 'done'; note: string | null }>
  | Readonly<{ kind: 'retry'; reason: string }>
  | Readonly<{ kind: 'fail'; reason: string }>;

const retryable = (failure: RunFailureKind, attempts: number, maxAttempts: number): boolean => {
  switch (failure) {
    case 'modelTimeout':
    case 'unexpected':
      return attempts < maxAttempts;
    case 'modelBehavior':
      return attempts < Math.min(2, maxAttempts);
    case 'invalidInput':
    case 'maxTurns':
    case 'configuration':
    case 'modelRefusal':
    case 'guardrail':
      return false;
  }
};

export const planRunOutcome = (outcome: RunOutcome, attempts: number, maxAttempts: number): RunPlan => {
  switch (outcome.kind) {
    case 'completed':
      return { kind: 'commit', drafts: outcome.drafts, eventStatus: 'done', note: null };
    case 'failed':
      if (outcome.failure === 'modelRefusal' || outcome.failure === 'guardrail') {
        return { kind: 'commit', drafts: [], eventStatus: 'done', note: `${outcome.failure}: ${outcome.reason}` };
      }
      return retryable(outcome.failure, attempts, maxAttempts)
        ? { kind: 'retry', reason: `${outcome.failure}: ${outcome.reason}` }
        : { kind: 'fail', reason: `${outcome.failure}: ${outcome.reason}` };
  }
};

export const maxAttemptsOf = (attempts: ReadonlyArray<number>): number => Math.max(0, ...attempts);
