export type RunLimits = Readonly<{ maxTurns: number; maxDurationMs: number }>;

export const HARD_ABORT_GRACE_MS = 30_000;

export type LimitDecision = Readonly<{ kind: 'proceed' }> | Readonly<{ kind: 'pause'; reason: 'turns' | 'duration' }>;

export const decideRunLimits = (
  run: Readonly<{ modelCalls: number; elapsedMs: number }>,
  limits: RunLimits,
): LimitDecision => {
  if (run.elapsedMs >= limits.maxDurationMs) {
    return { kind: 'pause', reason: 'duration' };
  }
  return run.modelCalls >= limits.maxTurns ? { kind: 'pause', reason: 'turns' } : { kind: 'proceed' };
};

export const hardAbortAfterMs = (limits: RunLimits): number => limits.maxDurationMs + HARD_ABORT_GRACE_MS;

export const ROUTINE_BUDGET_MULTIPLIER = 4;
export const ROUTINE_BUDGET_SAMPLE = 10;

export const median = (values: ReadonlyArray<number>): number | null => {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2 : (sorted[middle] ?? 0);
};

export const routineSpendCap = (
  routine: Readonly<{ budgetUsd: number | null }>,
  recentCostsUsd: ReadonlyArray<number>,
  floorUsd: number,
): number => {
  if (routine.budgetUsd !== null) {
    return routine.budgetUsd;
  }
  if (recentCostsUsd.length < ROUTINE_BUDGET_SAMPLE) {
    return floorUsd;
  }
  const calibrated = ROUTINE_BUDGET_MULTIPLIER * (median(recentCostsUsd.slice(0, ROUTINE_BUDGET_SAMPLE)) ?? 0);
  return calibrated > 0 ? calibrated : floorUsd;
};
