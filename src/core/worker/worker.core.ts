import { latestWrites, type MemoryWrite } from '../memory/memory.core';
import { z } from 'zod';
import type { ApprovalRequest } from '../approval/approval.core';
import type { PauseReason } from '../guards/budget.core';
import { replyTargetSchema, type ReplyTarget } from '../inbox/inbox.types';
import { TIMER_DUE, timerDuePayloadSchema, type TimerOp } from '../scheduler/scheduler.core';
import { isTaskPath } from '../memory/task.core';
import { MEMORY_EXTRACT } from '../memory/extraction.core';
import { SESSION_COMPACT } from '../session/compaction.core';
import type { InboxEvent } from '../inbox/inbox.types';
import type { OutboxDraft } from '../outbox/outbox.types';
import {
  agentVersionIdSchema,
  approvalIdOf,
  routineIdOf,
  type AgentVersionId,
  type ApprovalId,
  type RoutineId,
} from '../shared/ids';

export type RunFailureKind =
  | 'maxTurns'
  | 'modelBehavior'
  | 'modelTimeout'
  | 'modelRefusal'
  | 'guardrail'
  | 'configuration'
  | 'unexpected';

export type StagedEffects = Readonly<{
  drafts: ReadonlyArray<OutboxDraft>;
  memoryWrites: ReadonlyArray<MemoryWrite>;
  deliveryWrites: ReadonlyArray<MemoryWrite>;
  timerOps: ReadonlyArray<TimerOp>;
}>;

export type RunOutcome =
  | Readonly<{ kind: 'deferred'; state: string; requests: ReadonlyArray<ApprovalRequest>; effects: StagedEffects }>
  | (Readonly<{ kind: 'completed' }> & StagedEffects)
  | Readonly<{ kind: 'failed'; failure: RunFailureKind; reason: string }>
  | Readonly<{ kind: 'aborted'; reason: 'duration' | 'stop' }>;

export type RunPlan =
  | Readonly<{ kind: 'defer'; state: string; requests: ReadonlyArray<ApprovalRequest>; effects: StagedEffects }>
  | (Readonly<{ kind: 'commit'; note: string | null }> & StagedEffects)
  | Readonly<{ kind: 'retry'; reason: string }>
  | Readonly<{ kind: 'fail'; reason: string }>
  | Readonly<{ kind: 'abort'; reason: 'duration' | 'stop' }>;

const retryable = (failure: RunFailureKind, attempts: number, maxAttempts: number): boolean => {
  switch (failure) {
    case 'modelTimeout':
    case 'unexpected':
      return attempts < maxAttempts;
    case 'modelBehavior':
      return attempts < Math.min(2, maxAttempts);
    case 'maxTurns':
    case 'configuration':
    case 'modelRefusal':
    case 'guardrail':
      return false;
  }
};

export const planRunOutcome = (outcome: RunOutcome, attempts: number, maxAttempts: number): RunPlan => {
  switch (outcome.kind) {
    case 'deferred':
      return {
        kind: 'defer',
        state: outcome.state,
        requests: outcome.requests,
        effects: {
          ...outcome.effects,
          memoryWrites: latestWrites(outcome.effects.memoryWrites),
          deliveryWrites: latestWrites(outcome.effects.deliveryWrites),
        },
      };
    case 'completed':
      return {
        kind: 'commit',
        drafts: outcome.drafts,
        memoryWrites: latestWrites(outcome.memoryWrites),
        deliveryWrites: latestWrites(outcome.deliveryWrites),
        timerOps: outcome.timerOps,
        note: null,
      };
    case 'aborted':
      return { kind: 'abort', reason: outcome.reason };
    case 'failed':
      if (outcome.failure === 'modelRefusal' || outcome.failure === 'guardrail') {
        return {
          kind: 'commit',
          drafts: [],
          memoryWrites: [],
          deliveryWrites: [],
          timerOps: [],
          note: `${outcome.failure}: ${outcome.reason}`,
        };
      }
      return retryable(outcome.failure, attempts, maxAttempts)
        ? { kind: 'retry', reason: `${outcome.failure}: ${outcome.reason}` }
        : { kind: 'fail', reason: `${outcome.failure}: ${outcome.reason}` };
  }
};

export const maxAttemptsOf = (attempts: ReadonlyArray<number>): number => Math.max(0, ...attempts);

export type PendingApprovalRow = Readonly<{
  id: ApprovalId;
  callId: string;
  toolName: string;
  arguments: unknown;
  expiresAt: Date;
}>;

export type DeferralPlan = Readonly<{
  approvals: ReadonlyArray<PendingApprovalRow>;
  drafts: ReadonlyArray<OutboxDraft>;
  pendingState: string;
}>;

const pendingStateSchema = z.object({
  state: z.string(),
  callIds: z.array(z.string()).readonly(),
  replyTo: replyTargetSchema.nullable(),
  agentVersionId: agentVersionIdSchema,
  routineId: z.string().transform(routineIdOf).nullable().default(null),
  deliveryWrites: z
    .array(z.object({ path: z.string(), content: z.string() }))
    .readonly()
    .default([]),
});

export type PendingState = Readonly<z.infer<typeof pendingStateSchema>>;

export const encodePendingState = (pending: PendingState): string => JSON.stringify(pending);

export const decodePendingState = (raw: string): PendingState | null => {
  try {
    const parsed = pendingStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

export const planDeferral = (
  state: string,
  requests: ReadonlyArray<ApprovalRequest>,
  ids: ReadonlyArray<ApprovalId>,
  replyTo: ReplyTarget | null,
  now: Date,
  ttlMs: number,
  describe: (request: ApprovalRequest) => string,
  agentVersionId: AgentVersionId,
  routineId: RoutineId | null = null,
  deliveryWrites: ReadonlyArray<MemoryWrite> = [],
): DeferralPlan => {
  const approvals = requests.map((request, index) => ({
    id: ids[index] ?? approvalIdOf(`${request.callId}-approval`),
    callId: request.callId,
    toolName: request.toolName,
    arguments: request.arguments,
    expiresAt: new Date(now.getTime() + ttlMs),
  }));
  return {
    approvals,
    drafts:
      replyTo === null
        ? []
        : approvals.map((approval) => ({
            channel: replyTo.channel,
            kind: 'approval_request' as const,
            body: { address: replyTo.address, text: describe(approval), approvalId: approval.id },
          })),
    pendingState: encodePendingState({
      state,
      callIds: requests.map((request) => request.callId),
      replyTo,
      agentVersionId,
      routineId,
      deliveryWrites,
    }),
  };
};

export type AbortPlan = Readonly<{ kind: 'retry' }> | Readonly<{ kind: 'fail' }>;

export const planAbort = (attempts: number, maxAttempts: number): AbortPlan =>
  attempts < maxAttempts ? { kind: 'retry' } : { kind: 'fail' };

export type SessionState =
  | Readonly<{ status: 'active'; pendingState: null; pauseReason: null }>
  | Readonly<{ status: 'awaiting_approval'; pendingState: string; pauseReason: null }>
  | Readonly<{ status: 'paused'; pendingState: null; pauseReason: PauseReason }>;

export const planSessionState = (run: Readonly<{
  deferredState: string | null;
  pause: PauseReason | null;
  resuming: boolean;
  clearsPause: boolean;
}>): SessionState | null => {
  if (run.deferredState !== null) {
    return { status: 'awaiting_approval', pendingState: run.deferredState, pauseReason: null };
  }
  if (run.pause !== null) {
    return { status: 'paused', pendingState: null, pauseReason: run.pause };
  }
  return run.resuming || run.clearsPause ? { status: 'active', pendingState: null, pauseReason: null } : null;
};

export const taskPathsOf = (events: ReadonlyArray<Readonly<{ kind: string; payload: unknown }>>): ReadonlyArray<string> => [
  ...new Set(
    events.flatMap((event) => {
      if (event.kind !== TIMER_DUE) {
        return [];
      }
      const parsed = timerDuePayloadSchema.safeParse(event.payload);
      const task = parsed.success ? (parsed.data.task ?? null) : null;
      return task !== null && isTaskPath(task) ? [task] : [];
    }),
  ),
];

const HOUSEKEEPING_KINDS: ReadonlySet<string> = new Set([SESSION_COMPACT, MEMORY_EXTRACT]);

export const isHousekeeping = (event: Pick<InboxEvent, 'kind'>): boolean => HOUSEKEEPING_KINDS.has(event.kind);

export const housekeepingBatch = <Event extends Pick<InboxEvent, 'kind' | 'scope'>>(
  events: ReadonlyArray<Event>,
): ReadonlyArray<Event> => {
  const first = events[0];
  return first === undefined
    ? []
    : events.filter((event) => event.kind === first.kind && event.scope.personId === first.scope.personId);
};
