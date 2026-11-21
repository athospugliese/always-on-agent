import type { RunMeter } from '../usage/run-meter';
import {
  autoReleaseNotice,
  decideModelCall,
  pausedRunNote,
  type BudgetLimits,
  type PauseReason,
} from './budget.core';

export type GuardStop = Readonly<{ kind: 'paused'; reason: PauseReason; spentUsd: number }>;

export type GuardVerdict = Readonly<{ kind: 'proceed' }> | Readonly<{ kind: 'stop'; note: string }>;

export class RunGuard {
  private releasesUsed = 0;
  private notices: ReadonlyArray<string> = [];
  private stopped: GuardStop | null = null;
  private stopNote: string | null = null;

  constructor(
    private readonly meter: RunMeter,
    private readonly limits: BudgetLimits,
    readonly monthSpentBeforeUsd: number,
    private readonly monthlyWaived: boolean,
  ) {}

  beforeCall(): GuardVerdict {
    if (this.stopNote !== null) {
      return { kind: 'stop', note: this.stopNote };
    }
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
          return { kind: 'proceed' };
        case 'autoRelease':
          this.releasesUsed = decision.release;
          this.notices = [...this.notices, autoReleaseNotice(decision.release, decision.spentUsd, this.limits)];
          continue;
        case 'pause':
          this.stopped = { kind: 'paused', reason: decision.reason, spentUsd: decision.spentUsd };
          this.stopNote = pausedRunNote(decision.reason);
          return { kind: 'stop', note: this.stopNote };
      }
    }
  }

  releaseNotices(): ReadonlyArray<string> {
    return this.notices;
  }

  stop(): GuardStop | null {
    return this.stopped;
  }
}
