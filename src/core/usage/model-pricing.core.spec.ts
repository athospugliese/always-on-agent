import { describe, expect, it } from 'vitest';
import { costOf, MODEL_PRICES, priceOf } from './model-pricing.core';

describe('priceOf', () => {
  it('returns the price of a known model', () => {
    expect(priceOf('gpt-6-luna')).toEqual({ ok: true, value: MODEL_PRICES['gpt-6-luna'] });
  });

  it('rejects a model without a price', () => {
    expect(priceOf('gpt-unknown')).toEqual({ ok: false, error: { kind: 'unpricedModel', model: 'gpt-unknown' } });
  });
});

describe('costOf', () => {
  const price = { inputPerMillion: 2, cachedInputPerMillion: 0.1, outputPerMillion: 10 };

  it('charges cached input at the cache price and the rest at the input price', () => {
    const cost = costOf(price, { inputTokens: 1_000_000, cachedInputTokens: 400_000, outputTokens: 100_000 });
    expect(cost).toBeCloseTo(600_000 * 2e-6 + 400_000 * 0.1e-6 + 100_000 * 10e-6, 10);
  });

  it('never counts more cached tokens than input tokens', () => {
    expect(costOf(price, { inputTokens: 100, cachedInputTokens: 500, outputTokens: 0 })).toBeCloseTo(100 * 0.1e-6, 12);
  });

  it('costs nothing without tokens', () => {
    expect(costOf(price, { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 })).toBe(0);
  });
});
