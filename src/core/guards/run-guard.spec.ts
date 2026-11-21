import { describe, expect, it } from 'vitest';
import { RunMeter } from '../usage/run-meter';
import { RunGuard } from './run-guard';

const price = { inputPerMillion: 1, cachedInputPerMillion: 0.1, outputPerMillion: 1 };
const limits = { perRunUsd: 0.25, monthlyUsd: 10, autoReleases: 2 };
const spend = (meter: RunMeter, usd: number): void => {
  meter.record({ inputTokens: Math.round(usd * 1_000_000), cachedInputTokens: 0, outputTokens: 0 });
};

describe('RunGuard', () => {
  it('releases twice with a notice each time, then pauses for good', () => {
    const meter = new RunMeter('m', price);
    const guard = new RunGuard(meter, limits, 0, false);

    expect(guard.beforeCall()).toEqual({ kind: 'proceed' });
    spend(meter, 0.3);
    expect(guard.beforeCall()).toEqual({ kind: 'proceed' });
    spend(meter, 0.3);
    expect(guard.beforeCall()).toEqual({ kind: 'proceed' });
    expect(guard.releaseNotices()).toHaveLength(2);
    expect(guard.stop()).toBeNull();

    spend(meter, 0.3);
    expect(guard.beforeCall().kind).toBe('stop');
    expect(guard.stop()).toMatchObject({ kind: 'paused', reason: 'response' });
    expect(guard.beforeCall().kind).toBe('stop');
  });

  it('uses every release a single expensive call skipped past', () => {
    const meter = new RunMeter('m', price);
    const guard = new RunGuard(meter, limits, 0, false);
    spend(meter, 0.6);

    expect(guard.beforeCall()).toEqual({ kind: 'proceed' });
    expect(guard.releaseNotices()).toHaveLength(2);
  });

  it('pauses before the first call when the monthly budget is spent, unless continue released the run', () => {
    expect(new RunGuard(new RunMeter('m', price), limits, 10, false).beforeCall().kind).toBe('stop');
    expect(new RunGuard(new RunMeter('m', price), limits, 10, true).beforeCall()).toEqual({ kind: 'proceed' });
  });
});
