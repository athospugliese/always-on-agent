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
    const guard = new RunGuard(meter, limits, 0, false);
    spend(meter, 0.6);

    expect(guard.beforeCall([])).toEqual({ kind: 'proceed', warning: null });
    expect(guard.releaseNotices()).toHaveLength(2);
  });

  it('pauses before the first call when the monthly budget is spent, unless continue released the run', () => {
    expect(new RunGuard(new RunMeter('m', price), limits, 10, false).beforeCall([]).kind).toBe('stop');
    expect(new RunGuard(new RunMeter('m', price), limits, 10, true).beforeCall([])).toEqual({ kind: 'proceed', warning: null });
  });

  const exchangeItems = (index: number) => [
    { type: 'function_call', callId: `c${String(index)}`, name: 'memory_list', arguments: '{}' },
    { type: 'function_call_result', callId: `c${String(index)}`, name: 'memory_list', status: 'completed', output: 'vazio' },
  ];
  const repeated = (count: number) => Array.from({ length: count }, (_, index) => exchangeItems(index)).flat();

  it('ignores the tool calls that were already in the history before the run', () => {
    const guard = new RunGuard(new RunMeter('m', price), limits, 0, false);
    const history = repeated(5);
    expect(guard.beforeCall(history)).toEqual({ kind: 'proceed', warning: null });
    expect(guard.beforeCall([...history, ...repeated(1)])).toEqual({ kind: 'proceed', warning: null });
  });

  it('warns from the third repeat and stops the run on the fifth', () => {
    const guard = new RunGuard(new RunMeter('m', price), limits, 0, false);
    const start = [{ role: 'user', content: 'oi' }];
    guard.beforeCall(start);

    const warned = guard.beforeCall([...start, ...repeated(3)]);
    expect(warned.kind === 'proceed' && warned.warning).toContain('3 vezes');

    expect(guard.beforeCall([...start, ...repeated(5)]).kind).toBe('stop');
    expect(guard.stop()).toMatchObject({ kind: 'loop', loop: { reason: 'repeatedCall', repeats: 5 } });
  });
});
