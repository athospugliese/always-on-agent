import { err, ok, type Result } from '../shared/result';
import type { ModelCallUsage } from './usage.core';

export type ModelPrice = Readonly<{
  inputPerMillion: number;
  cachedInputPerMillion: number;
  outputPerMillion: number;
}>;

export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  'gpt-6-luna': { inputPerMillion: 0.1, cachedInputPerMillion: 0.01, outputPerMillion: 0.5 },
  'gpt-6.1-sol': { inputPerMillion: 2, cachedInputPerMillion: 0.1, outputPerMillion: 10 },
};

export type PricingError = Readonly<{ kind: 'unpricedModel'; model: string }>;

export const priceOf = (
  model: string,
  prices: Readonly<Record<string, ModelPrice>> = MODEL_PRICES,
): Result<ModelPrice, PricingError> => {
  const price = prices[model];
  return price === undefined ? err({ kind: 'unpricedModel', model }) : ok(price);
};

const TOKENS_PER_MILLION = 1_000_000;

export const costOf = (price: ModelPrice, usage: ModelCallUsage): number => {
  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const uncached = usage.inputTokens - cached;
  return (
    (uncached * price.inputPerMillion + cached * price.cachedInputPerMillion + usage.outputTokens * price.outputPerMillion) /
    TOKENS_PER_MILLION
  );
};
