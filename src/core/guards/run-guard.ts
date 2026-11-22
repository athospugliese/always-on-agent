import type { RunMeter } from '../usage/run-meter';
import type { RunCut } from '../usage/usage.core';
import { autoReleaseNotice, decideModelCall, pausedRunNote, type BudgetLimits, type PauseReason } from './budget.core';
import type { GuardStop } from './guard-outcome.core';
import { decideRunLimits, type RunLimits } from './limits.core';
import { callIdsOf, decideLoop, exchangesAfter, LOOP_LIMITS, loopWarning, stoppedRunNote, type LoopLimits } from './loop.core';

export type GuardVerdict =
  | Readonly<{ kind: 'proceed'; warning: string | null }>
  | Readonly<{ kind: 'stop'; note: string }>;

export type RunGuardOptions = Readonly<{
  meter: RunMeter;
  budget: BudgetLimits;
  monthSpentBeforeUsd: number;
  monthlyWaived: boolean;
  runLimits: RunLimits;
  loopLimits?: LoopLimits;
  startedAtMs: number;
  clock: () => number;
}>;

const PAUSE_CUTS: Readonly<Record<PauseReason, RunCut['kind']>> = {
  response: 'responseBudget',
  monthly: 'monthlyBudget',
  routine_budget: 'routineBudget',
  turns: 'turns',
  duration: 'duration',
};

export class RunGuard {
  private releasesUsed = 0;
  private notices: ReadonlyArray<string> = [];
  private recordedCuts: ReadonlyArray<RunCut> = [];
  private stopped: GuardStop | null = null;
  private stopNote: string | null = null;
  private earlierCallIds: ReadonlySet<string> | null = null;
  private truncated: ReadonlySet<string> = new Set();

  constructor(private readonly options: RunGuardOptions) {}

  get monthSpentBeforeUsd(): number {
    return this.options.monthSpentBeforeUsd;
  }

  beforeCall(input: ReadonlyArray<unknown>): GuardVerdict {
    if (this.stopNote !== null) {
      return { kind: 'stop', note: this.stopNote };
    }
    this.earlierCallIds ??= callIdsOf(input);
    const loopLimits = this.options.loopLimits ?? LOOP_LIMITS;
    const loop = decideLoop(exchangesAfter(input, this.earlierCallIds), loopLimits);
    if (loop.kind === 'stop') {
      this.cut({ kind: loop.reason, detail: loop.reason === 'repeatedCall' ? loop.toolName : String(loop.errors) });
      return this.halt({ kind: 'loop', loop }, stoppedRunNote(loop));
    }
    const limits = decideRunLimits(
      {
        modelCalls: this.options.meter.totals().modelCalls,
        elapsedMs: this.options.clock() - this.options.startedAtMs,
      },
      this.options.runLimits,
    );
    if (limits.kind === 'pause') {
      return this.pause(limits.reason, this.options.meter.costUsd());
    }
    const budget = this.checkBudget();
    if (budget !== null) {
      return budget;
    }
    return { kind: 'proceed', warning: loop.kind === 'warn' ? loopWarning(loop.toolName, loop.repeats, loopLimits) : null };
  }

  recordTruncations(callIds: ReadonlyArray<string>): void {
    this.truncated = new Set([...this.truncated, ...callIds]);
  }

  releaseNotices(): ReadonlyArray<string> {
    return this.notices;
  }

  cuts(): ReadonlyArray<RunCut> {
    return this.truncated.size === 0
      ? this.recordedCuts
      : [...this.recordedCuts, { kind: 'toolOutput', detail: `${String(this.truncated.size)} resultado(s) acima de 40 KB` }];
  }

  stop(): GuardStop | null {
    return this.stopped;
  }

  private checkBudget(): GuardVerdict | null {
    for (;;) {
      const decision = decideModelCall(
        {
          runSpentUsd: this.options.meter.costUsd(),
          monthSpentBeforeUsd: this.options.monthSpentBeforeUsd,
          releasesUsed: this.releasesUsed,
          monthlyWaived: this.options.monthlyWaived,
        },
        this.options.budget,
      );
      switch (decision.kind) {
        case 'proceed':
          return null;
        case 'autoRelease':
          this.releasesUsed = decision.release;
          this.notices = [...this.notices, autoReleaseNotice(decision.release, decision.spentUsd, this.options.budget)];
          this.cut({ kind: 'responseBudget', detail: `liberação automática ${String(decision.release)}` });
          continue;
        case 'pause':
          return this.pause(decision.reason, decision.spentUsd);
      }
    }
  }

  private pause(reason: PauseReason, spentUsd: number): GuardVerdict {
    this.cut({ kind: PAUSE_CUTS[reason], detail: 'pausa' });
    return this.halt({ kind: 'paused', reason, spentUsd }, pausedRunNote(reason));
  }

  noteCut(entry: RunCut): void {
    this.cut(entry);
  }

  private cut(entry: RunCut): void {
    this.recordedCuts = [...this.recordedCuts, entry];
  }

  private halt(stop: GuardStop, note: string): GuardVerdict {
    this.stopped = stop;
    this.stopNote = note;
    return { kind: 'stop', note };
  }
}
