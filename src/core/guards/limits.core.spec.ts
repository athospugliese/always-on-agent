import { describe, expect, it } from 'vitest';
import { decideRunLimits, hardAbortAfterMs, median, routineSpendCap } from './limits.core';

describe('decideRunLimits', () => {
  const limits = { maxTurns: 10, maxDurationMs: 120_000 };

  it('proceeds under both caps', () => {
    expect(decideRunLimits({ modelCalls: 9, elapsedMs: 119_999 }, limits)).toEqual({ kind: 'proceed' });
  });

  it('pauses on the turn cap and, first, on the duration cap', () => {
    expect(decideRunLimits({ modelCalls: 10, elapsedMs: 0 }, limits)).toEqual({ kind: 'pause', reason: 'turns' });
    expect(decideRunLimits({ modelCalls: 10, elapsedMs: 120_000 }, limits)).toEqual({ kind: 'pause', reason: 'duration' });
  });

  it('aborts a stuck call 30 s after the duration cap', () => {
    expect(hardAbortAfterMs(limits)).toBe(150_000);
  });
});

describe('median', () => {
  it('handles odd, even and empty samples', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('routineSpendCap', () => {
  const ten = [0.01, 0.02, 0.01, 0.03, 0.02, 0.02, 0.01, 0.02, 0.05, 0.02];

  it('uses the floor until the routine has 10 runs', () => {
    expect(routineSpendCap({ budgetUsd: null }, ten.slice(0, 9), 0.25)).toBe(0.25);
  });

  it('uses 4 times the median of the last 10 runs after that', () => {
    expect(routineSpendCap({ budgetUsd: null }, ten, 0.25)).toBeCloseTo(0.08, 10);
  });

  it('prefers the cap the routine declares', () => {
    expect(routineSpendCap({ budgetUsd: 1 }, ten, 0.25)).toBe(1);
  });

  it('falls back to the floor when the calibrated cap is zero', () => {
    expect(routineSpendCap({ budgetUsd: null }, Array.from({ length: 10 }, () => 0), 0.25)).toBe(0.25);
  });
});
