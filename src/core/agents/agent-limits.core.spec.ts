import { describe, expect, it } from 'vitest';
import { parseVersionLimits, resolveAgentLimits, type AgentLimits } from './agent-limits.core';

const defaults: AgentLimits = {
  maxTurns: 10,
  maxDurationMs: 120_000,
  perRunUsd: 0.25,
  autoReleases: 2,
  loop: { repeatWarnAt: 3, repeatStopAt: 5, consecutiveErrorStopAt: 8 },
  window: { staleToolResultTurns: 3, toolOutputBytes: 40_960 },
  compaction: { tokens: 24_000, recentItems: 20 },
  injected: { maxLines: 200, maxBytes: 16_384 },
};

describe('resolveAgentLimits', () => {
  it('falls back to the defaults for every missing key', () => {
    expect(resolveAgentLimits({}, defaults)).toEqual(defaults);
  });

  it('takes each limit the version declares', () => {
    const resolved = resolveAgentLimits(
      { max_turns: 4, run_budget_usd: 0.1, repeated_call_limit: 6, tool_error_limit: 3, compaction_tokens: 8000, injected_max_lines: 50 },
      defaults,
    );
    expect(resolved).toMatchObject({
      maxTurns: 4,
      perRunUsd: 0.1,
      loop: { repeatWarnAt: 4, repeatStopAt: 6, consecutiveErrorStopAt: 3 },
      compaction: { tokens: 8000, recentItems: 20 },
      injected: { maxLines: 50, maxBytes: 16_384 },
    });
  });
});

describe('parseVersionLimits', () => {
  it('reads stored limits and treats a legacy or broken value as no limits', () => {
    expect(parseVersionLimits({ max_turns: 3 })).toEqual({ max_turns: 3 });
    expect(parseVersionLimits(null)).toEqual({});
    expect(parseVersionLimits({ max_turns: -1 })).toEqual({});
  });
});
