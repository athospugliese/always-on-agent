import type {
  AgentId,
  AgentVersionId,
  ConversationId,
  EventId,
  OrgId,
  PersonId,
  RoutineId,
  RunId,
} from '../shared/ids';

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

export type RunUsageOutcome = 'sent' | 'silent' | 'deferred' | 'paused' | 'stopped' | 'retry' | 'failed';

export const finishedOutcome = (
  guarded: 'completed' | 'paused' | 'stopped',
  draftCount: number,
): RunUsageOutcome => (guarded === 'completed' ? (draftCount > 0 ? 'sent' : 'silent') : guarded);

export type InitiatorKind = 'person' | 'routine' | 'handoff' | 'system';

export type RunInitiator = Readonly<{ kind: InitiatorKind; id: PersonId | RoutineId | null }>;

export type RunCutKind =
  | 'responseBudget'
  | 'monthlyBudget'
  | 'routineBudget'
  | 'turns'
  | 'duration'
  | 'repeatedCall'
  | 'toolErrors'
  | 'toolOutput'
  | 'requiredMemory'
  | 'stop'
  | 'memoryConflict'
  | 'injectedContext';

export type RunCut = Readonly<{ kind: RunCutKind; detail: string }>;

export type RunUsageReceipt = Readonly<{
  id: string;
  runId: RunId;
  orgId: OrgId;
  agentId: AgentId;
  agentVersionId: AgentVersionId;
  conversationId: ConversationId;
  originEventId: EventId | null;
  model: string;
  modelCalls: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  durationMs: number;
  costUsd: number;
  outcome: RunUsageOutcome;
  cuts: ReadonlyArray<RunCut>;
  initiatorKind: InitiatorKind;
  initiatorId: PersonId | RoutineId | null;
  routineId: RoutineId | null;
  occurrenceDueAt: Date | null;
}>;

export const usageReceipt = (
  run: Readonly<{
    id: string;
    runId: RunId;
    orgId: OrgId;
    agentId: AgentId;
    agentVersionId: AgentVersionId;
    conversationId: ConversationId;
    originEventId: EventId | null;
    model: string;
    initiator: RunInitiator;
    routineId: RoutineId | null;
    occurrenceDueAt: Date | null;
  }>,
  totals: RunUsageTotals,
  costUsd: number,
  durationMs: number,
  outcome: RunUsageOutcome,
  cuts: ReadonlyArray<RunCut> = [],
): RunUsageReceipt => ({
  id: run.id,
  runId: run.runId,
  orgId: run.orgId,
  agentId: run.agentId,
  agentVersionId: run.agentVersionId,
  conversationId: run.conversationId,
  originEventId: run.originEventId,
  model: run.model,
  initiatorKind: run.initiator.kind,
  initiatorId: run.initiator.id,
  routineId: run.routineId,
  occurrenceDueAt: run.occurrenceDueAt,
  cuts,
  modelCalls: totals.modelCalls,
  inputTokens: totals.inputTokens,
  cachedInputTokens: totals.cachedInputTokens,
  outputTokens: totals.outputTokens,
  durationMs: Math.max(0, Math.round(durationMs)),
  costUsd,
  outcome,
});
