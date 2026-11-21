import { describe, expect, it } from 'vitest';
import { finishedOutcome, NO_USAGE, sumUsage, usageReceipt } from './usage.core';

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
      initiator: { kind: 'person' as const, id: 'p1' },
      routineId: null,
      occurrenceDueAt: null,
    };
    expect(usageReceipt(run, NO_USAGE, 0, 12.6, 'sent').durationMs).toBe(13);
    expect(usageReceipt(run, NO_USAGE, 0, -5, 'retry').durationMs).toBe(0);
  });
});

describe('finishedOutcome', () => {
  it('tells a run that queued messages from a silent one', () => {
    expect(finishedOutcome('completed', 2)).toBe('sent');
    expect(finishedOutcome('completed', 0)).toBe('silent');
    expect(finishedOutcome('paused', 1)).toBe('paused');
    expect(finishedOutcome('stopped', 1)).toBe('stopped');
  });
});
