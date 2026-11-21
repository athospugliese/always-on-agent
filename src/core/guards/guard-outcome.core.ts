import type { OutboxDraft } from '../outbox/outbox.core';
import { runBudgetNotices, type BudgetLimits, type PauseReason } from './budget.core';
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
