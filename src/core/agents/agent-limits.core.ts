import { z } from 'zod';
import type { LoopLimits } from '../guards/loop.core';
import type { InjectedLimits } from '../memory/memory.core';
import type { CompactionLimits } from '../session/compaction.core';
import type { WindowLimits } from '../session/window.core';

const positiveInt = z.number().int().positive();

export const versionLimitsSchema = z
  .object({
    max_turns: positiveInt.optional(),
    max_duration_ms: positiveInt.optional(),
    run_budget_usd: z.number().positive().optional(),
    run_budget_auto_releases: z.number().int().nonnegative().optional(),
    repeated_call_limit: z.number().int().min(2).optional(),
    tool_error_limit: positiveInt.optional(),
    tool_output_bytes: z.number().int().min(1024).optional(),
    compaction_tokens: z.number().int().min(1000).optional(),
    window_recent_items: positiveInt.optional(),
    stale_tool_result_turns: positiveInt.optional(),
    injected_max_lines: positiveInt.optional(),
    injected_max_bytes: z.number().int().min(1024).optional(),
  })
  .strict();

export type VersionLimits = Readonly<z.infer<typeof versionLimitsSchema>>;

export type AgentLimits = Readonly<{
  maxTurns: number;
  maxDurationMs: number;
  perRunUsd: number;
  autoReleases: number;
  loop: LoopLimits;
  window: WindowLimits;
  compaction: CompactionLimits;
  injected: InjectedLimits;
}>;

export const parseVersionLimits = (raw: unknown): VersionLimits => {
  const parsed = versionLimitsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : {};
};

export const resolveAgentLimits = (version: VersionLimits, defaults: AgentLimits): AgentLimits => {
  const repeatStopAt = version.repeated_call_limit ?? defaults.loop.repeatStopAt;
  return {
    maxTurns: version.max_turns ?? defaults.maxTurns,
    maxDurationMs: version.max_duration_ms ?? defaults.maxDurationMs,
    perRunUsd: version.run_budget_usd ?? defaults.perRunUsd,
    autoReleases: version.run_budget_auto_releases ?? defaults.autoReleases,
    loop: {
      repeatStopAt,
      repeatWarnAt:
        version.repeated_call_limit === undefined ? defaults.loop.repeatWarnAt : Math.max(1, repeatStopAt - 2),
      consecutiveErrorStopAt: version.tool_error_limit ?? defaults.loop.consecutiveErrorStopAt,
    },
    window: {
      staleToolResultTurns: version.stale_tool_result_turns ?? defaults.window.staleToolResultTurns,
      toolOutputBytes: version.tool_output_bytes ?? defaults.window.toolOutputBytes,
    },
    compaction: {
      tokens: version.compaction_tokens ?? defaults.compaction.tokens,
      recentItems: version.window_recent_items ?? defaults.compaction.recentItems,
    },
    injected: {
      maxLines: version.injected_max_lines ?? defaults.injected.maxLines,
      maxBytes: version.injected_max_bytes ?? defaults.injected.maxBytes,
    },
  };
};
