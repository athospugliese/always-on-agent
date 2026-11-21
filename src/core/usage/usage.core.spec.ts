import { describe, expect, it } from 'vitest';
import { NO_USAGE, sumUsage, usageReceipt } from './usage.core';

describe('sumUsage', () => {
  it('adds the tokens of every model call', () => {
    expect(
      sumUsage([
        { inputTokens: 100, cachedInputTokens: 40, outputTokens: 10 },
        { inputTokens: 200, cachedInputTokens: 0, outputTokens: 30 },
      ]),
    ).toEqual({ inputTokens: 300, cachedInputTokens: 40, outputTokens: 40, modelCalls: 2 });
  });

  it('is empty without calls', () => {
    expect(sumUsage([])).toEqual(NO_USAGE);
  });
});

describe('usageReceipt', () => {
  it('rounds the duration and never makes it negative', () => {
    const run = {
      id: 'u1',
      runId: 'r1',
      orgId: 'o1',
      agentId: 'a1',
      agentVersionId: 'v1',
      conversationId: 'c1',
      originEventId: null,
      model: 'gpt-6-luna',
    };
    expect(usageReceipt(run, NO_USAGE, 0, 12.6, 'completed').durationMs).toBe(13);
    expect(usageReceipt(run, NO_USAGE, 0, -5, 'retry').durationMs).toBe(0);
  });
});
