import type { RunMeter } from '../usage/run-meter';
import {
  autoReleaseNotice,
  decideModelCall,
  pausedRunNote,
  type BudgetLimits,
} from './budget.core';
import type { GuardStop } from './guard-outcome.core';
import { callIdsOf, decideLoop, exchangesAfter, loopWarning, stoppedRunNote } from './loop.core';

export type GuardVerdict =
  | Readonly<{ kind: 'proceed'; warning: string | null }>
  | Readonly<{ kind: 'stop'; note: string }>;

export class RunGuard {
  private releasesUsed = 0;
  private notices: ReadonlyArray<string> = [];
  private stopped: GuardStop | null = null;
  private stopNote: string | null = null;
  private earlierCallIds: ReadonlySet<string> | null = null;

  constructor(
    private readonly meter: RunMeter,
    private readonly limits: BudgetLimits,
    readonly monthSpentBeforeUsd: number,
    private readonly monthlyWaived: boolean,
  ) {}

  beforeCall(input: ReadonlyArray<unknown>): GuardVerdict {
    if (this.stopNote !== null) {
      return { kind: 'stop', note: this.stopNote };
    }
    this.earlierCallIds ??= callIdsOf(input);
    const loop = decideLoop(exchangesAfter(input, this.earlierCallIds));
    if (loop.kind === 'stop') {
      return this.halt({ kind: 'loop', loop }, stoppedRunNote(loop));
    }
    const budget = this.checkBudget();
    if (budget !== null) {
      return budget;
    }
    return { kind: 'proceed', warning: loop.kind === 'warn' ? loopWarning(loop.toolName, loop.repeats) : null };
  }

  releaseNotices(): ReadonlyArray<string> {
    return this.notices;
  }

  stop(): GuardStop | null {
    return this.stopped;
  }

  private checkBudget(): GuardVerdict | null {
    for (;;) {
      const decision = decideModelCall(
        {
          runSpentUsd: this.meter.costUsd(),
          monthSpentBeforeUsd: this.monthSpentBeforeUsd,
          releasesUsed: this.releasesUsed,
          monthlyWaived: this.monthlyWaived,
        },
        this.limits,
      );
      switch (decision.kind) {
        case 'proceed':
          return null;
        case 'autoRelease':
          this.releasesUsed = decision.release;
          this.notices = [...this.notices, autoReleaseNotice(decision.release, decision.spentUsd, this.limits)];
          continue;
        case 'pause':
          return this.halt(
            { kind: 'paused', reason: decision.reason, spentUsd: decision.spentUsd },
            pausedRunNote(decision.reason),
          );
      }
    }
  }

  private halt(stop: GuardStop, note: string): GuardVerdict {
    this.stopped = stop;
    this.stopNote = note;
    return { kind: 'stop', note };
  }
}
