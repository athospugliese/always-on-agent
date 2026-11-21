import { describe, expect, it } from 'vitest';
import { RunMeter } from '../usage/run-meter';
import { RunGuard, type RunGuardOptions } from './run-guard';

const price = { inputPerMillion: 1, cachedInputPerMillion: 0.1, outputPerMillion: 1 };
const limits = { perRunUsd: 0.25, monthlyUsd: 10, autoReleases: 2 };
const guardWith = (meter: RunMeter, overrides: Partial<RunGuardOptions> = {}): RunGuard =>
  new RunGuard({
    meter,
    budget: limits,
    monthSpentBeforeUsd: 0,
    monthlyWaived: false,
    runLimits: { maxTurns: 10, maxDurationMs: 60_000 },
    startedAtMs: 0,
    clock: () => 0,
    ...overrides,
  });

const spend = (meter: RunMeter, usd: number): void => {
  meter.record({ inputTokens: Math.round(usd * 1_000_000), cachedInputTokens: 0, outputTokens: 0 });
};

describe('RunGuard', () => {
  it('releases twice with a notice each time, then pauses for good', () => {
    const meter = new RunMeter('m', price);
    const guard = guardWith(meter);

    expect(guard.beforeCall([])).toEqual({ kind: 'proceed', warning: null });
    spend(meter, 0.3);
    expect(guard.beforeCall([])).toEqual({ kind: 'proceed', warning: null });
    spend(meter, 0.3);
    expect(guard.beforeCall([])).toEqual({ kind: 'proceed', warning: null });
    expect(guard.releaseNotices()).toHaveLength(2);
    expect(guard.stop()).toBeNull();

    spend(meter, 0.3);
    expect(guard.beforeCall([]).kind).toBe('stop');
    expect(guard.stop()).toMatchObject({ kind: 'paused', reason: 'response' });
    expect(guard.beforeCall([]).kind).toBe('stop');
  });

  it('uses every release a single expensive call skipped past', () => {
    const meter = new RunMeter('m', price);
    const guard = guardWith(meter);
    spend(meter, 0.6);

    expect(guard.beforeCall([])).toEqual({ kind: 'proceed', warning: null });
    expect(guard.releaseNotices()).toHaveLength(2);
  });

  it('pauses before the first call when the monthly budget is spent, unless continue released the run', () => {
    expect(guardWith(new RunMeter('m', price), { monthSpentBeforeUsd: 10 }).beforeCall([]).kind).toBe('stop');
    expect(guardWith(new RunMeter('m', price), { monthSpentBeforeUsd: 10, monthlyWaived: true }).beforeCall([])).toEqual({ kind: 'proceed', warning: null });
  });

  const exchangeItems = (index: number) => [
    { type: 'function_call', callId: `c${String(index)}`, name: 'memory_list', arguments: '{}' },
    { type: 'function_call_result', callId: `c${String(index)}`, name: 'memory_list', status: 'completed', output: 'vazio' },
  ];
  const repeated = (count: number) => Array.from({ length: count }, (_, index) => exchangeItems(index)).flat();

  it('ignores the tool calls that were already in the history before the run', () => {
    const guard = guardWith(new RunMeter('m', price));
    const history = repeated(5);
    expect(guard.beforeCall(history)).toEqual({ kind: 'proceed', warning: null });
    expect(guard.beforeCall([...history, ...repeated(1)])).toEqual({ kind: 'proceed', warning: null });
  });

  it('warns from the third repeat and stops the run on the fifth', () => {
    const guard = guardWith(new RunMeter('m', price));
    const start = [{ role: 'user', content: 'oi' }];
    guard.beforeCall(start);

    const warned = guard.beforeCall([...start, ...repeated(3)]);
    expect(warned.kind === 'proceed' && warned.warning).toContain('3 vezes');

    expect(guard.beforeCall([...start, ...repeated(5)]).kind).toBe('stop');
    expect(guard.stop()).toMatchObject({ kind: 'loop', loop: { reason: 'repeatedCall', repeats: 5 } });
  });

  it('pauses on the turn cap and on the duration cap, and records the cuts', () => {
    const meter = new RunMeter('m', price);
    const byTurns = guardWith(meter, { runLimits: { maxTurns: 1, maxDurationMs: 60_000 } });
    expect(byTurns.beforeCall([]).kind).toBe('proceed');
    meter.record({ inputTokens: 1, cachedInputTokens: 0, outputTokens: 0 });
    expect(byTurns.beforeCall([]).kind).toBe('stop');
    expect(byTurns.stop()).toMatchObject({ kind: 'paused', reason: 'turns' });
    expect(byTurns.cuts()).toEqual([{ kind: 'turns', detail: 'pausa' }]);

    let now = 0;
    const byTime = guardWith(new RunMeter('m', price), { clock: () => now, runLimits: { maxTurns: 10, maxDurationMs: 1_000 } });
    expect(byTime.beforeCall([]).kind).toBe('proceed');
    now = 1_000;
    expect(byTime.beforeCall([]).kind).toBe('stop');
    expect(byTime.stop()).toMatchObject({ kind: 'paused', reason: 'duration' });
  });

  it('pauses a routine run right at its spend cap, without automatic releases', () => {
    const meter = new RunMeter('m', price);
    const guard = guardWith(meter, { budget: { ...limits, perRunUsd: 0.1, autoReleases: 0, capReason: 'routine_budget' } });
    spend(meter, 0.1);
    expect(guard.beforeCall([]).kind).toBe('stop');
    expect(guard.stop()).toMatchObject({ kind: 'paused', reason: 'routine_budget' });
    expect(guard.releaseNotices()).toEqual([]);
  });

  it('records a cut tool result once, however many calls carry it', () => {
    const guard = guardWith(new RunMeter('m', price));
    guard.recordTruncations(['c1']);
    guard.recordTruncations(['c1']);
    guard.recordTruncations([]);
    expect(guard.cuts()).toEqual([{ kind: 'toolOutput', detail: '1 resultado(s) acima de 40 KB' }]);
  });
});
