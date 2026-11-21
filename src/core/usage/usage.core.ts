export type ModelCallUsage = Readonly<{
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}>;

export type RunUsageTotals = ModelCallUsage & Readonly<{ modelCalls: number }>;

export const NO_USAGE: RunUsageTotals = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, modelCalls: 0 };

export const sumUsage = (calls: ReadonlyArray<ModelCallUsage>): RunUsageTotals =>
  calls.reduce<RunUsageTotals>(
    (total, call) => ({
      inputTokens: total.inputTokens + call.inputTokens,
      cachedInputTokens: total.cachedInputTokens + call.cachedInputTokens,
      outputTokens: total.outputTokens + call.outputTokens,
      modelCalls: total.modelCalls + 1,
    }),
    NO_USAGE,
  );

export type RunUsageOutcome = 'completed' | 'deferred' | 'paused' | 'stopped' | 'retry' | 'failed';

export type RunUsageReceipt = Readonly<{
  id: string;
  runId: string;
  orgId: string;
  agentId: string;
  agentVersionId: string;
  conversationId: string;
  originEventId: string | null;
  model: string;
  modelCalls: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  durationMs: number;
  costUsd: number;
  outcome: RunUsageOutcome;
}>;

export const usageReceipt = (
  run: Readonly<{
    id: string;
    runId: string;
    orgId: string;
    agentId: string;
    agentVersionId: string;
    conversationId: string;
    originEventId: string | null;
    model: string;
  }>,
  totals: RunUsageTotals,
  costUsd: number,
  durationMs: number,
  outcome: RunUsageOutcome,
): RunUsageReceipt => ({
  ...run,
  modelCalls: totals.modelCalls,
  inputTokens: totals.inputTokens,
  cachedInputTokens: totals.cachedInputTokens,
  outputTokens: totals.outputTokens,
  durationMs: Math.max(0, Math.round(durationMs)),
  costUsd,
  outcome,
});
