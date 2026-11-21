import type { OutboxDraft } from '../outbox/outbox.types';
import type { RunCut } from '../usage/usage.core';
import { pauseNotice, runBudgetNotices, type BudgetLimits, type PauseReason } from './budget.core';
import { loopStopNotice, type LoopStop } from './loop.core';

export type GuardStop =
  | Readonly<{ kind: 'paused'; reason: PauseReason; spentUsd: number }>
  | Readonly<{ kind: 'loop'; loop: LoopStop }>;

export type GuardOutcome = Readonly<{
  notices: ReadonlyArray<string>;
  pause: PauseReason | null;
  outcome: 'completed' | 'paused' | 'stopped';
  label: string;
  dropRepeatedDrafts: boolean;
}>;

export const planGuardOutcome = (
  run: Readonly<{
    stop: GuardStop | null;
    releaseNotices: ReadonlyArray<string>;
    monthSpentBeforeUsd: number;
    runCostUsd: number;
  }>,
  limits: BudgetLimits,
): GuardOutcome => {
  const paused = run.stop?.kind === 'paused' ? run.stop : null;
  const budgetNotices = runBudgetNotices(
    {
      releaseNotices: run.releaseNotices,
      pause: paused,
      monthSpentBeforeUsd: run.monthSpentBeforeUsd,
      runCostUsd: run.runCostUsd,
    },
    limits,
  );
  if (run.stop === null) {
    return { notices: budgetNotices, pause: null, outcome: 'completed', label: 'done', dropRepeatedDrafts: false };
  }
  switch (run.stop.kind) {
    case 'paused':
      return {
        notices: budgetNotices,
        pause: run.stop.reason,
        outcome: 'paused',
        label: `paused reason=${run.stop.reason}`,
        dropRepeatedDrafts: false,
      };
    case 'loop':
      return {
        notices: [...budgetNotices, loopStopNotice(run.stop.loop)],
        pause: null,
        outcome: 'stopped',
        label: `stopped reason=${run.stop.loop.reason}`,
        dropRepeatedDrafts: run.stop.loop.reason === 'repeatedCall',
      };
  }
};

export const distinctDrafts = (drafts: ReadonlyArray<OutboxDraft>): ReadonlyArray<OutboxDraft> => {
  const seen = new Set<string>();
  return drafts.filter((draft) => {
    const key = JSON.stringify([draft.channel, draft.kind, draft.body]);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};

export const STOP_NOTICE = 'Parei a run como você pediu. Nada do que ela fez foi aplicado.';

export const RESUME_TIMEOUT_NOTICE =
  'A ação aprovada não terminou dentro do teto de duração e não foi aplicada. Peça de novo se ainda quiser.';

export type AbortedRunPlan = Readonly<{
  events: 'release' | 'cancel' | 'done';
  pause: PauseReason | null;
  outcome: 'paused' | 'stopped' | 'failed';
  notice: string;
  cut: RunCut;
}>;

export const planAbortedRun = (
  reason: 'duration' | 'stop',
  spentUsd: number,
  limits: BudgetLimits,
  resuming = false,
): AbortedRunPlan => {
  switch (reason) {
    case 'duration':
      if (resuming) {
        return {
          events: 'done',
          pause: null,
          outcome: 'failed',
          notice: RESUME_TIMEOUT_NOTICE,
          cut: { kind: 'duration', detail: 'retomada de aprovação abortada no meio de uma chamada' },
        };
      }
      return {
        events: 'release',
        pause: 'duration',
        outcome: 'paused',
        notice: pauseNotice('duration', spentUsd, limits),
        cut: { kind: 'duration', detail: 'abortada no meio de uma chamada' },
      };
    case 'stop':
      return {
        events: 'cancel',
        pause: null,
        outcome: 'stopped',
        notice: STOP_NOTICE,
        cut: { kind: 'stop', detail: 'pedido da pessoa' },
      };
  }
};
