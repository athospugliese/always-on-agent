import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AgentService, type RunOptions } from '../agent/agent.service';
import { AgentRunContext } from '../agent/run-context';
import { AgentDirectory } from '../agents/agent.directory';
import { modelNameFor, scopeForAgent, type AgentIdentity, type ModelAlias, type ResolvedAgent } from '../agents/agents.core';
import { agentBehind, describeAgentLookupError, isAgentInactive } from '../agents/agents.errors';
import {
  APPROVAL_DECIDED,
  APPROVAL_TTL_MS,
  parseApprovalDecided,
  planResume,
} from '../approval/approval.core';
import { ApprovalRepository } from '../approval/approval.repository';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { DB, type Database, type Executor } from '../db/db.module';
import { buildRunInput, orderBatch, personOfBatch, type DescribeEvent } from '../inbox/inbox.core';
import { describeInputError } from '../inbox/inbox.errors';
import { InboxRepository } from '../inbox/inbox.repository';
import type { EventScope, InboxEvent, InboxKey, ReplyTarget } from '../inbox/inbox.types';
import { buildInjectedMemory, readScopesFor, STARTUP_PATHS, type InjectedMemory, type ScopedMemory } from '../memory/memory.core';
import { activeTaskBlock, parseActiveTask } from '../memory/task.core';
import {
  EXTRACTION_MAX_MESSAGES,
  EXTRACTION_SOURCE,
  extractionMessagesOf,
  extractionPayloadSchema,
  extractionSourceId,
  MEMORY_EXTRACT,
  MEMORY_WRITE_TOOL,
  notePathsOf,
  planExtraction,
  renderExtractionInput,
  shouldExtract,
} from '../memory/extraction.core';
import { buildDreamBlock, DREAM_MAX_TURNS, isWikiPath, MEMORY_DREAM } from '../memory/dream.core';
import {
  COMPACTION_SOURCE,
  compactionSourceId,
  FACTS_INDEX_LINE,
  FACTS_PATH,
  mergeFacts,
  needsCompaction,
  planCompaction,
  renderTranscript,
  SESSION_COMPACT,
  summaryText,
  withIndexLine,
} from '../session/compaction.core';
import { INSTRUCTIONS_PATH, NOTES_INDEX_PATH, versionedWrites, type MemoryWrite } from '../memory/memory.core';
import { CURRENT_SCHEMA_VERSION, MESSAGE_RECEIVED, type NewEvent } from '../inbox/inbox.types';
import { RUN_PRIORITY } from '../inbox/inbox.core';
import { MemoryRepository } from '../memory/memory.repository';
import { MemoryConflictError } from '../memory/memory.errors';
import { notifiesOnFailure } from '../outbox/delivery-failure.core';
import type { OutboxDraft } from '../outbox/outbox.types';
import { OutboxRepository } from '../outbox/outbox.repository';
import { EventRouter } from '../inbox/event.router';
import { TimerRepository } from '../scheduler/timer.repository';
import { PostgresSession } from '../session/postgres-session';
import { SessionRepository } from '../session/session.repository';
import { checkpointedEventIds } from '../session/checkpoint.core';
import { resolveAgentLimits, type AgentLimits } from '../agents/agent-limits.core';
import { ToolRegistry } from '../tools/tool.registry';
import { assertNever } from '../shared/assert-never';
import { err } from '../shared/result';
import { TriggerService } from '../trigger/trigger.service';
import {
  budgetNoticeDrafts,
  releaseFailedNotice,
  startOfUtcMonth,
  type BudgetLimits,
  type PauseReason,
} from '../guards/budget.core';
import { distinctDrafts, planGuardOutcome } from '../guards/guard-outcome.core';
import { RunGuard } from '../guards/run-guard';
import {
  hardAbortAfterMs,
  ROUTINE_BUDGET_SAMPLE,
  routineSpendCap,
  type RunLimits,
} from '../guards/limits.core';
import {
  FULL_MEMORY_ACCESS,
  missingRequiredFiles,
  readableScopes,
  requiredFileKey,
  requiredMemoryNotice,
  routineBudgetLimits,
  routineScopeOf,
  type MemoryAccess,
  type RequiredFile,
  type Routine,
} from '../routines/routine.core';
import { RoutineRepository } from '../routines/routine.repository';
import { ControlRepository } from '../control/control.repository';
import { isPaused, isReadOnly } from '../control/controls.core';
import { StopRequestRepository } from '../control/stop-request.repository';
import { PersonTimezoneService } from '../memory/person-timezone.service';
import { deliveryWritesTarget } from '../memory/pending-writes.core';
import { PendingWritesRepository } from '../memory/pending-writes.repository';
import { priceOf } from '../usage/model-pricing.core';
import { RunMeter } from '../usage/run-meter';
import { RunUsageRepository } from '../usage/run-usage.repository';
import { initiatorOf, isRoutineEvent, oneRoutineOccurrence, routineOccurrenceOf } from '../usage/run-record.core';
import { finishedOutcome, usageReceipt, type RunCut, type RunUsageOutcome } from '../usage/usage.core';
import { RunAbort, type RunAbortReason } from '../agent/run-abort';
import { planAbortedRun } from '../guards/guard-outcome.core';
import { RunLockService } from './run-lock.service';
import {
  decodePendingState,
  housekeepingBatch,
  isHousekeeping,
  maxAttemptsOf,
  planAbort,
  planDeferral,
  planRunOutcome,
  planSessionState,
  taskPathsOf,
  type PendingState,
  type RunOutcome,
  type StagedEffects,
} from './worker.core';
import { approvalIdOf, eventIdOf, runIdOf, type EventId, type RunId, type SessionId } from '../shared/ids';

const RETRY_DELAY_MS = 5_000;
const CHECKPOINT_SCAN = 200;
const STOP_POLL_MS = 1_000;
const READ_ONLY_REASON = 'O modo só leitura está ligado; peça de novo depois do "modo escrita".';

export type RunResult = 'idle' | 'committed' | 'retry' | 'failed';

type PauseRelease = Readonly<{ clearsPause: boolean; monthlyWaived: boolean }>;

const SAME_PAUSE: PauseRelease = { clearsPause: false, monthlyWaived: false };

type RunFrame = Readonly<{
  scope: EventScope;
  agent: ResolvedAgent;
  runId: RunId;
  sessionId: SessionId;
  claimed: ReadonlyArray<InboxEvent>;
  session: PostgresSession;
  context: AgentRunContext;
  resuming: boolean;
  clearsPause: boolean;
  meter: RunMeter;
  guard: RunGuard;
  routine: Routine | null;
  abort: AbortController;
  readOnly: boolean;
  startedAt: Date;
  limits: AgentLimits;
  dreaming: boolean;
}>;

@Injectable()
export class RunService {
  private readonly logger = new Logger(RunService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly inbox: InboxRepository,
    private readonly sessions: SessionRepository,
    private readonly outbox: OutboxRepository,
    private readonly memory: MemoryRepository,
    private readonly timers: TimerRepository,
    private readonly approvals: ApprovalRepository,
    private readonly agents: AgentDirectory,
    private readonly router: EventRouter,
    private readonly agent: AgentService,
    private readonly locks: RunLockService,
    private readonly trigger: TriggerService,
    private readonly usage: RunUsageRepository,
    private readonly routines: RoutineRepository,
    private readonly timezones: PersonTimezoneService,
    private readonly pendingWrites: PendingWritesRepository,
    private readonly controls: ControlRepository,
    private readonly stops: StopRequestRepository,
    private readonly tools: ToolRegistry,
  ) {}

  async processInbox(key: InboxKey): Promise<void> {
    const lookup = await this.agents.resolve(key.agentId);
    const agent = agentBehind(lookup);
    if (!lookup.ok && isAgentInactive(lookup.error)) {
      this.logger.log(
        `run held agent=${key.agentId} conversation=${key.conversationId}: ${describeAgentLookupError(lookup.error)}`,
      );
      return;
    }
    if (!lookup.ok) {
      this.logger.error(
        `${agent === null ? 'run skipped' : 'agent misconfigured'} agent=${key.agentId}: ${describeAgentLookupError(lookup.error)}`,
      );
    }
    if (agent === null) {
      return;
    }
    if (isPaused(await this.controls.controlsFor(agent.identity.orgId, key.agentId))) {
      this.logger.log(`run held agent=${agent.identity.slug} conversation=${key.conversationId}: paused`);
      return;
    }
    const locked = await this.locks.withRunLock(key, () => this.drainInbox(key, agent));
    if (!locked.ok) {
      this.logger.log(`run skipped agent=${key.agentId} conversation=${key.conversationId}: lock held`);
    }
  }

  private async drainInbox(key: InboxKey, first: ResolvedAgent): Promise<void> {
    let active: ResolvedAgent | null = first;
    while (active !== null) {
      const result = await this.runOnce(key, active);
      if (result !== 'committed' && result !== 'failed') {
        return;
      }
      active = agentBehind(await this.agents.resolve(key.agentId));
    }
  }

  private async runOnce(key: InboxKey, active: ResolvedAgent): Promise<RunResult> {
    const runId = runIdOf(randomUUID());
    const base = scopeForAgent(active.identity, key.conversationId, null);
    const open = await this.sessions.openStateFor(base);
    if (open.pendingState !== null) {
      return this.runAwaitingApproval(base, active, runId, open.id, open.pendingState);
    }
    if (open.pauseReason !== null) {
      return this.runPaused(base, active, runId, open.id, open.pauseReason);
    }
    return this.runFresh(base, active, runId, open.id, SAME_PAUSE);
  }

  private async runPaused(
    base: EventScope,
    active: ResolvedAgent,
    runId: RunId,
    sessionId: SessionId,
    reason: PauseReason,
  ): Promise<RunResult> {
    const key: InboxKey = { agentId: base.agentId, conversationId: base.conversationId };
    const staleDecisions = await this.inbox.claimPending(key, runId, [APPROVAL_DECIDED]);
    if (staleDecisions.length > 0) {
      await this.inbox.markDone(this.db, staleDecisions.map((event) => event.id));
      this.logger.warn(`approval decisions ignored (session paused) agent=${base.agentId} count=${String(staleDecisions.length)}`);
    }
    if (reason === 'monthly') {
      const spent = await this.usage.spentSince(base.agentId, startOfUtcMonth(new Date()));
      if (spent < this.config.budget.monthlyUsd) {
        this.logger.log(`monthly budget renewed agent=${active.identity.slug} conversation=${base.conversationId}`);
        return this.runFresh(base, active, runId, sessionId, { clearsPause: true, monthlyWaived: false });
      }
    }
    const pending = await this.inbox.pendingOf(key);
    if (!pending.some((event) => event.controlIntent === 'continue')) {
      return 'idle';
    }
    this.logger.log(`run released by continue agent=${active.identity.slug} conversation=${base.conversationId}`);
    return this.runFresh(base, active, runId, sessionId, { clearsPause: true, monthlyWaived: true });
  }

  private async runFresh(
    base: EventScope,
    active: ResolvedAgent,
    runId: RunId,
    sessionId: SessionId,
    release: PauseRelease,
  ): Promise<RunResult> {
    const key: InboxKey = { agentId: base.agentId, conversationId: base.conversationId };
    const all = await this.inbox.claimPending(key, runId);
    if (all.length === 0) {
      return 'idle';
    }
    const staleDecisions = all.filter((event) => event.kind === APPROVAL_DECIDED);
    const { batch: claimed, deferred } = oneRoutineOccurrence(all.filter((event) => event.kind !== APPROVAL_DECIDED));
    await this.inbox.unclaim(this.db, deferred.map((event) => event.id));
    if (staleDecisions.length > 0) {
      await this.inbox.markDone(this.db, staleDecisions.map((event) => event.id));
      this.logger.warn(
        `approval decisions ignored (nothing pending) agent=${base.agentId} count=${String(staleDecisions.length)}`,
      );
    }
    if (claimed.length === 0) {
      return 'committed';
    }
    const housekeeping = claimed.filter(isHousekeeping);
    if (housekeeping.length > 0 && claimed.some((event) => !isHousekeeping(event) && event.scope.personId !== null)) {
      await this.inbox.unclaim(this.db, housekeeping.map((event) => event.id));
      return this.runBatch(base, active, runId, sessionId, release, claimed.filter((event) => !isHousekeeping(event)));
    }
    const housekeepingRun = housekeepingBatch(housekeeping);
    if (housekeepingRun.length > 0) {
      await this.inbox.unclaim(this.db, claimed.filter((event) => !housekeepingRun.includes(event)).map((event) => event.id));
      return housekeepingRun[0]?.kind === SESSION_COMPACT
        ? this.runCompaction(base, active, runId, sessionId, housekeepingRun)
        : this.runExtraction(base, active, runId, sessionId, housekeepingRun);
    }
    return this.runBatch(base, active, runId, sessionId, release, claimed);
  }

  private async runBatch(
    base: EventScope,
    active: ResolvedAgent,
    runId: RunId,
    sessionId: SessionId,
    release: PauseRelease,
    claimed: ReadonlyArray<InboxEvent>,
  ): Promise<RunResult> {
    const eventIds = claimed.map((event) => event.id);
    this.logger.log(
      `run start run=${runId} agent=${active.identity.slug} conversation=${base.conversationId} events=${String(claimed.length)}`,
    );
    const personId = personOfBatch(claimed);
    const timezone = await this.timezones.timezoneFor(base.orgId, base.agentId, personId);
    const input = buildRunInput(claimed, this.describe, timezone, new Date());
    if (!input.ok) {
      await this.inbox.markFailed(eventIds);
      this.logger.error(`run failed run=${runId} reason=${describeInputError(input.error)}`);
      return 'failed';
    }
    const resumed = checkpointedEventIds(await this.sessions.trailingCheckpoints(sessionId, CHECKPOINT_SCAN), eventIds);
    const fresh = claimed.filter((event) => !resumed.has(event.id));
    const freshInput = fresh.length === claimed.length ? input : buildRunInput(fresh, this.describe, timezone, new Date());
    const text = fresh.length === 0 || !freshInput.ok ? null : freshInput.value.text;
    const checkpointAt = resumed.size === 0 ? null : await this.sessions.firstCheckpointAt(sessionId, [...resumed]);
    if (resumed.size > 0) {
      this.logger.log(
        `run resumes from checkpoint run=${runId} agent=${active.identity.slug} events=${String(resumed.size)} fresh=${String(fresh.length)}`,
      );
    }
    const now = new Date();
    const scope: EventScope = { ...base, personId };
    const monthSpent = await this.usage.spentSince(scope.agentId, startOfUtcMonth(now));
    const occurrence = routineOccurrenceOf(claimed);
    const routine = occurrence === null ? null : await this.routines.findById(occurrence.routineId);
    const frame = this.frame(scope, active, runId, sessionId, claimed, input.value.replyTo, now, {
      resuming: false,
      ...release,
      monthSpentBeforeUsd: monthSpent,
      routine,
      routineCapUsd: await this.routineCap(routine),
      timezone,
      readOnly: isReadOnly(await this.controls.controlsFor(scope.orgId, scope.agentId)),
    });
    if (checkpointAt !== null) {
      frame.context.resumeReadsFrom(checkpointAt);
    }
    if (routine !== null) {
      const missing = missingRequiredFiles(routine.requiredFiles, await this.loadRequired(scope, routine));
      if (missing.length > 0) {
        await this.stopForRequiredMemory(frame, routine, missing);
        return 'committed';
      }
    }
    return this.executeGuarded(frame, async () => {
      const injected = await this.injectedFor(frame);
      const preamble = await this.preambleFor(frame, injected);
      return this.agent.execute(
        active,
        preamble,
        text,
        frame.session,
        frame.context,
        this.runOptions(frame, injected.preferences),
      );
    });
  }

  private async runCompaction(
    base: EventScope,
    active: ResolvedAgent,
    runId: RunId,
    sessionId: SessionId,
    claimed: ReadonlyArray<InboxEvent>,
  ): Promise<RunResult> {
    const now = new Date();
    const frame = this.frame(base, active, runId, sessionId, claimed, null, now, {
      resuming: false,
      ...SAME_PAUSE,
      monthSpentBeforeUsd: await this.usage.spentSince(base.agentId, startOfUtcMonth(now)),
      routine: null,
      routineCapUsd: null,
      timezone: this.config.defaultTimezone,
      readOnly: false,
      modelAlias: 'fast',
    });
    const eventIds = claimed.map((event) => event.id);
    const plan = planCompaction(await this.sessions.loadItems(sessionId), frame.limits.compaction);
    if (plan === null) {
      await this.db.transaction(async (tx) => {
        await this.inbox.markDone(tx, eventIds);
        await this.recordUsage(frame, 'silent', tx);
      });
      return 'committed';
    }
    this.logger.log(
      `compaction start run=${runId} agent=${active.identity.slug} session=${sessionId} items=${String(plan.items.length)} through=${String(plan.coversThroughSeq)}`,
    );
    const summary = await this.agent.summarize(renderTranscript(plan), frame.meter, frame.guard, frame.abort.signal);
    if (!summary.ok) {
      return this.retryOrFail(frame, eventIds, `compaction: ${summary.error}`);
    }
    const scope = frame.context.writeScope();
    const known = await this.memory.loadVersioned(scope, [FACTS_PATH, NOTES_INDEX_PATH]);
    const facts = mergeFacts(known.get(FACTS_PATH)?.content ?? null, summary.value.facts);
    const index = facts === null ? null : withIndexLine(known.get(NOTES_INDEX_PATH)?.content ?? null, FACTS_INDEX_LINE);
    const writes: ReadonlyArray<MemoryWrite> = [
      ...(facts === null ? [] : [{ path: FACTS_PATH, content: facts }]),
      ...(index === null ? [] : [{ path: NOTES_INDEX_PATH, content: index }]),
    ];
    const reads: ReadonlyMap<string, string | null> = new Map(
      [FACTS_PATH, NOTES_INDEX_PATH].map((path) => [path, known.get(path)?.version ?? null] as const),
    );
    try {
      await this.db.transaction(async (tx) => {
        await this.sessions.appendSummary(
          tx,
          sessionId,
          { role: 'user', content: summaryText(summary.value.summary, plan.firstSeq, plan.coversThroughSeq) },
          plan.coversThroughSeq,
        );
        await this.writeMemory(tx, scope, versionedWrites(writes, reads, now), sessionId);
        await this.inbox.markDone(tx, eventIds);
        await this.recordUsage(frame, 'silent', tx);
      });
    } catch (error: unknown) {
      if (error instanceof MemoryConflictError) {
        return this.retryOrFail(frame, eventIds, error.message, [{ kind: 'memoryConflict', detail: error.paths.join(', ') }]);
      }
      throw error;
    }
    this.logger.log(
      `compaction done run=${runId} agent=${active.identity.slug} through=${String(plan.coversThroughSeq)} facts=${String(summary.value.facts.length)} cost=${frame.meter.costUsd().toFixed(6)}`,
    );
    return 'committed';
  }

  private async runExtraction(
    base: EventScope,
    active: ResolvedAgent,
    runId: RunId,
    sessionId: SessionId,
    claimed: ReadonlyArray<InboxEvent>,
  ): Promise<RunResult> {
    const scope: EventScope = { ...base, personId: claimed[0]?.scope.personId ?? null };
    const now = new Date();
    const timezone = await this.timezones.timezoneFor(scope.orgId, scope.agentId, scope.personId);
    const frame = this.frame(scope, active, runId, sessionId, claimed, null, now, {
      resuming: false,
      ...SAME_PAUSE,
      monthSpentBeforeUsd: await this.usage.spentSince(scope.agentId, startOfUtcMonth(now)),
      routine: null,
      routineCapUsd: null,
      timezone,
      readOnly: isReadOnly(await this.controls.controlsFor(scope.orgId, scope.agentId)),
      modelAlias: 'fast',
    });
    const eventIds = claimed.map((event) => event.id);
    const messages = claimed
      .flatMap((event) => {
        const payload = extractionPayloadSchema.safeParse(event.payload);
        return payload.success ? payload.data.messages : [];
      })
      .slice(-EXTRACTION_MAX_MESSAGES);
    const target = frame.context.checkWrite();
    if (messages.length === 0 || frame.readOnly || !target.ok || target.value.kind !== 'person') {
      await this.db.transaction(async (tx) => {
        await this.inbox.markDone(tx, eventIds);
        await this.recordUsage(frame, 'silent', tx);
      });
      return 'committed';
    }
    const known = await this.memory.loadVersioned(target.value, [INSTRUCTIONS_PATH, NOTES_INDEX_PATH]);
    const stored = {
      instructions: known.get(INSTRUCTIONS_PATH)?.content ?? null,
      index: known.get(NOTES_INDEX_PATH)?.content ?? null,
    };
    const personNotes = await this.memory.filesOf(target.value);
    const noteContents = new Map(
      personNotes
        .filter((file) => file.path.startsWith('notes/') && file.path !== NOTES_INDEX_PATH)
        .map((file) => [file.path, file.content] as const),
    );
    const output = await this.agent.extract(
      renderExtractionInput(messages, { ...stored, noteContents }, timezone),
      frame.meter,
      frame.guard,
      frame.abort.signal,
    );
    if (!output.ok) {
      return this.retryOrFail(frame, eventIds, `extraction: ${output.error}`);
    }
    const notePaths = notePathsOf(output.value);
    const notes = await this.memory.loadVersioned(target.value, notePaths);
    const plan = planExtraction(
      { ...stored, notes: new Map(notePaths.map((path) => [path, notes.get(path)?.content ?? null] as const)) },
      output.value,
      messages,
      timezone,
    );
    const reads: ReadonlyMap<string, string | null> = new Map([
      ...[INSTRUCTIONS_PATH, NOTES_INDEX_PATH].map((path) => [path, known.get(path)?.version ?? null] as const),
      ...notePaths.map((path) => [path, notes.get(path)?.version ?? null] as const),
    ]);
    try {
      await this.db.transaction(async (tx) => {
        await this.writeMemory(tx, target.value, versionedWrites(plan.writes, reads, now), sessionId);
        await this.inbox.markDone(tx, eventIds);
        await this.recordUsage(frame, 'silent', tx);
      });
    } catch (error: unknown) {
      if (error instanceof MemoryConflictError) {
        return this.retryOrFail(frame, eventIds, error.message, [{ kind: 'memoryConflict', detail: error.paths.join(', ') }]);
      }
      throw error;
    }
    this.logger.log(
      `extraction done run=${runId} agent=${active.identity.slug} writes=${plan.writes.map((write) => write.path).join(',') || '-'} refused=${plan.refused.join(',') || '-'} cost=${frame.meter.costUsd().toFixed(6)}`,
    );
    return 'committed';
  }

  private extractionFor(frame: RunFrame, outcome: RunUsageOutcome): NewEvent | null {
    const messages = extractionMessagesOf(frame.claimed);
    const target = frame.context.checkWrite();
    const first = frame.claimed.find((event) => event.kind === MESSAGE_RECEIVED && event.scope.personId !== null);
    const open = shouldExtract({
      enabled: this.config.memoryExtract,
      hasMemoryWrite: frame.agent.version.toolNames.includes(MEMORY_WRITE_TOOL),
      readOnly: frame.readOnly,
      dreaming: frame.dreaming,
      writesPerson: target.ok && target.value.kind === 'person',
      finished: outcome === 'sent' || outcome === 'silent' || outcome === 'deferred',
      messages,
    });
    return !open || first === undefined
      ? null
      : {
          scope: frame.scope,
          source: EXTRACTION_SOURCE,
          sourceId: extractionSourceId(first.id),
          kind: MEMORY_EXTRACT,
          schemaVersion: CURRENT_SCHEMA_VERSION,
          payload: { messages },
        };
  }

  private async retryOrFail(
    frame: RunFrame,
    eventIds: ReadonlyArray<EventId>,
    reason: string,
    cuts: ReadonlyArray<RunCut> = [],
  ): Promise<RunResult> {
    const abort = planAbort(maxAttemptsOf(frame.claimed.map((event) => event.attempts)), this.config.runMaxAttempts);
    if (abort.kind === 'fail') {
      await this.failRun(frame, eventIds);
      this.logger.error(`run failed run=${frame.runId} reason=${reason}`);
      return 'failed';
    }
    await this.recordUsage(frame, 'retry', this.db, cuts);
    await this.inbox.release(eventIds);
    await this.trigger.triggerRetry(frame.context.inboxKey, RETRY_DELAY_MS);
    this.logger.warn(`run retry run=${frame.runId} reason=${reason}`);
    return 'retry';
  }

  private async maybeCompact(frame: RunFrame): Promise<void> {
    const rows = await this.sessions.loadItems(frame.sessionId);
    if (!needsCompaction(rows, frame.limits.compaction) || planCompaction(rows, frame.limits.compaction) === null) {
      return;
    }
    const lastSeq = rows.at(-1)?.seq ?? 0;
    const inserted = await this.inbox.insert(
      {
        scope: { ...frame.scope, personId: null },
        source: COMPACTION_SOURCE,
        sourceId: compactionSourceId(frame.sessionId, lastSeq),
        kind: SESSION_COMPACT,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        payload: { sessionId: frame.sessionId, lastSeq },
      },
      eventIdOf(randomUUID()),
    );
    if (inserted) {
      this.logger.log(`compaction requested agent=${frame.scope.agentId} session=${frame.sessionId} lastSeq=${String(lastSeq)}`);
      await this.trigger.triggerRun(frame.context.inboxKey, RUN_PRIORITY.routine);
    }
  }

  private async loadRequired(scope: EventScope, routine: Routine): Promise<ReadonlyMap<string, string | null>> {
    const loaded = new Map<string, string | null>();
    for (const file of routine.requiredFiles) {
      const memoryScope = readScopesFor(scope).find((candidate) => candidate.kind === file.scope);
      const files = memoryScope === undefined ? new Map<string, string>() : await this.memory.load(memoryScope, [file.path]);
      loaded.set(requiredFileKey(file), files.get(file.path) ?? null);
    }
    return loaded;
  }

  private async stopForRequiredMemory(
    frame: RunFrame,
    routine: Routine,
    missing: ReadonlyArray<RequiredFile>,
  ): Promise<void> {
    const target = routine.alertTo ?? this.config.defaultReplyTo;
    const notices = budgetNoticeDrafts([requiredMemoryNotice(routine.slug, missing)], target);
    await this.db.transaction(async (tx) => {
      await this.inbox.markDone(tx, frame.claimed.filter(isRoutineEvent).map((event) => event.id));
      await this.inbox.unclaim(tx, frame.claimed.filter((event) => !isRoutineEvent(event)).map((event) => event.id));
      await this.outbox.insertDrafts(
        tx,
        frame.scope,
        frame.runId,
        notices,
        { name: frame.agent.identity.displayName, avatarUrl: frame.agent.identity.avatarUrl },
        false,
        false,
      );
      await this.recordUsage(frame, 'failed', tx, [
        { kind: 'requiredMemory', detail: missing.map(requiredFileKey).join(', ') },
      ]);
    });
    if (notices.length > 0) {
      await this.trigger.triggerDispatch();
    }
    this.logger.warn(`run skipped run=${frame.runId} routine=${routine.slug} missing=${missing.map(requiredFileKey).join(',')}`);
  }

  private async injectedFor(frame: RunFrame): Promise<InjectedMemory> {
    return buildInjectedMemory(
      await this.loadMemory(frame.scope, frame.context.scope.memoryAccess),
      frame.limits.injected,
    );
  }

  private async preambleFor(frame: RunFrame, injected: InjectedMemory): Promise<string> {
    const access = frame.context.scope.memoryAccess;
    if (injected.cut) {
      frame.guard.noteCut({
        kind: 'injectedContext',
        detail: `${String(frame.limits.injected.maxLines)} linhas / ${String(frame.limits.injected.maxBytes)} bytes`,
      });
    }
    const taskBlock = await this.activeTasks(frame.scope, access, taskPathsOf(frame.claimed));
    const dreamBlock = frame.dreaming ? await this.dreamBlock(frame) : null;
    return [injected.preamble, taskBlock, dreamBlock].filter((part): part is string => part !== null).join('\n\n');
  }

  private async dreamBlock(frame: RunFrame): Promise<string> {
    const files = await this.memory.filesOf({ kind: 'agent', orgId: frame.scope.orgId, agentId: frame.scope.agentId });
    const since = frame.routine === null ? null : await this.usage.lastRoutineRun(frame.routine.id);
    return buildDreamBlock({
      since,
      wiki: new Map(files.filter((file) => isWikiPath(file.path)).map((file) => [file.path, file.content] as const)),
      notes: files
        .filter((file) => file.path.startsWith('notes/'))
        .map((file) => ({ path: file.path, bytes: Buffer.byteLength(file.content), updatedAt: file.updatedAt })),
      summaryBytes: await this.sessions.summaryBytes(frame.scope.agentId),
      sessions: await this.sessions.activitySince(frame.scope.agentId, frame.scope.conversationId, since),
      maxWikiRatio: this.config.dreamWikiMaxRatio,
    });
  }

  private async activeTasks(scope: EventScope, access: MemoryAccess, paths: ReadonlyArray<string>): Promise<string | null> {
    if (paths.length === 0) {
      return null;
    }
    const found = new Map<string, string>();
    for (const memoryScope of readableScopes(readScopesFor(scope), access)) {
      for (const [path, content] of await this.memory.load(memoryScope, paths)) {
        found.set(path, content);
      }
    }
    return activeTaskBlock(
      [...found].map(([path, content]) => parseActiveTask(path, content)),
      paths.filter((path) => !found.has(path)),
    );
  }

  private async loadMemory(scope: EventScope, access: MemoryAccess): Promise<ReadonlyArray<ScopedMemory>> {
    const scoped: ScopedMemory[] = [];
    for (const memoryScope of readableScopes(readScopesFor(scope), access)) {
      scoped.push({ kind: memoryScope.kind, files: await this.memory.load(memoryScope, STARTUP_PATHS) });
    }
    return scoped;
  }

  private async runAwaitingApproval(
    base: EventScope,
    active: ResolvedAgent,
    runId: RunId,
    sessionId: SessionId,
    rawPending: string,
  ): Promise<RunResult> {
    const key: InboxKey = { agentId: base.agentId, conversationId: base.conversationId };
    const pending = decodePendingState(rawPending);
    if (pending === null) {
      await this.sessions.setPending(this.db, sessionId, null);
      this.logger.error(`pending state unreadable, cleared session=${sessionId}`);
      return 'committed';
    }
    const claimed = await this.inbox.claimPending(key, runId, [APPROVAL_DECIDED]);
    const replyTo = await this.consumeDecisions(claimed, sessionId, pending);
    const plan = planResume(await this.approvals.forCalls(sessionId, pending.callIds));
    if (plan.kind === 'wait') {
      if (claimed.length === 0) {
        return 'idle';
      }
      await this.inbox.markDone(this.db, claimed.map((event) => event.id));
      this.logger.log(`approval recorded agent=${base.agentId} pending=${String(plan.pending)}`);
      return 'committed';
    }
    const resumeAgent = await this.agents.resolveVersion(base.agentId, pending.agentVersionId);
    if (!resumeAgent.ok) {
      return this.abandonPending(
        base,
        active.identity,
        pending,
        sessionId,
        claimed,
        replyTo,
        describeAgentLookupError(resumeAgent.error),
      );
    }
    if (isReadOnly(await this.controls.controlsFor(base.orgId, base.agentId))) {
      return this.abandonPending(base, active.identity, pending, sessionId, claimed, replyTo, READ_ONLY_REASON);
    }
    this.logger.log(
      `run resume run=${runId} agent=${active.identity.slug} version=${String(resumeAgent.value.version.version)} decisions=${String(plan.verdicts.size)}`,
    );
    const scope: EventScope = { ...base, personId: personOfBatch(claimed) };
    const resumedAt = new Date();
    const resumedRoutine = pending.routineId === null ? null : await this.routines.findById(pending.routineId);
    const monthSpent = await this.usage.spentSince(scope.agentId, startOfUtcMonth(resumedAt));
    const frame = this.frame(scope, resumeAgent.value, runId, sessionId, claimed, replyTo, resumedAt, {
      resuming: true,
      ...SAME_PAUSE,
      monthSpentBeforeUsd: monthSpent,
      routine: resumedRoutine,
      routineCapUsd: await this.routineCap(resumedRoutine),
      readOnly: isReadOnly(await this.controls.controlsFor(scope.orgId, scope.agentId)),
      timezone: await this.timezones.timezoneFor(scope.orgId, scope.agentId, scope.personId),
    });
    for (const write of pending.deliveryWrites) {
      frame.context.stageMemoryAfterDelivery(write);
    }
    return this.executeGuarded(frame, async () => {
      const injected = await this.injectedFor(frame);
      return this.agent.resume(
        resumeAgent.value,
        pending.state,
        plan.verdicts,
        frame.session,
        frame.context,
        this.runOptions(frame, injected.preferences),
      );
    });
  }

  private async abandonPending(
    base: EventScope,
    identity: AgentIdentity,
    pending: PendingState,
    sessionId: SessionId,
    claimed: ReadonlyArray<InboxEvent>,
    replyTo: ReplyTarget | null,
    reason: string,
  ): Promise<RunResult> {
    const runId = runIdOf(randomUUID());
    const target = replyTo ?? this.config.defaultReplyTo;
    await this.db.transaction(async (tx) => {
      await this.approvals.rejectForCalls(tx, sessionId, pending.callIds);
      await this.sessions.setPending(tx, sessionId, null);
      if (target !== null) {
        await this.outbox.insertDrafts(
          tx,
          base,
          runId,
          [
            {
              channel: target.channel,
              kind: 'message',
              body: { address: target.address, text: `A ação aprovada não pôde ser retomada. ${reason}` },
            },
          ],
          { name: identity.displayName, avatarUrl: identity.avatarUrl },
          true,
          false,
        );
      }
      await this.inbox.markDone(tx, claimed.map((event) => event.id));
    });
    await this.trigger.triggerDispatch();
    this.logger.error(`pending approval abandoned session=${sessionId} reason=${reason}`);
    return 'committed';
  }

  private async consumeDecisions(
    claimed: ReadonlyArray<InboxEvent>,
    sessionId: SessionId,
    pending: PendingState,
  ): Promise<ReplyTarget | null> {
    let replyTo = pending.replyTo;
    for (const event of claimed) {
      const decision = parseApprovalDecided(event.payload);
      if (!decision.ok) {
        this.logger.warn(`approval event invalid id=${event.id} reason=${decision.error}`);
        continue;
      }
      const consumed = await this.approvals.decide(
        decision.value.approvalId,
        sessionId,
        decision.value.verdict,
        decision.value.decidedBy,
        new Date(),
      );
      this.logger.log(
        `approval ${consumed ? decision.value.verdict : 'replay ignored'} id=${decision.value.approvalId}`,
      );
      replyTo = decision.value.replyTo ?? replyTo;
    }
    return replyTo;
  }

  private frame(
    scope: EventScope,
    agent: ResolvedAgent,
    runId: RunId,
    sessionId: SessionId,
    claimed: ReadonlyArray<InboxEvent>,
    replyTo: ReplyTarget | null,
    now: Date,
    mode: PauseRelease &
      Readonly<{
        resuming: boolean;
        monthSpentBeforeUsd: number;
        routine: Routine | null;
        routineCapUsd: number | null;
        timezone: string;
        readOnly: boolean;
        modelAlias?: ModelAlias;
      }>,
  ): RunFrame {
    const dreaming = claimed.some((event) => event.kind === MEMORY_DREAM);
    const meter = this.meterFor(mode.modelAlias ?? (dreaming ? 'strong' : agent.version.model));
    const limits = resolveAgentLimits(agent.version.limits, this.config.limits);
    return {
      scope,
      agent,
      runId,
      sessionId,
      claimed,
      resuming: mode.resuming,
      clearsPause: mode.clearsPause,
      meter,
      guard: new RunGuard({
        meter,
        budget: routineBudgetLimits(this.budgetOf(limits), mode.routineCapUsd),
        monthSpentBeforeUsd: mode.monthSpentBeforeUsd,
        monthlyWaived: mode.monthlyWaived,
        runLimits: this.runLimitsFor(mode.routine, limits, dreaming),
        loopLimits: limits.loop,
        startedAtMs: now.getTime(),
        clock: Date.now,
      }),
      routine: mode.routine,
      abort: new AbortController(),
      readOnly: mode.readOnly,
      startedAt: now,
      limits,
      dreaming,
      session: new PostgresSession(
        sessionId,
        this.sessions,
        mode.resuming
          ? null
          : {
              write: (items, checkpoint) =>
                this.db.transaction((tx) => this.sessions.append(tx, sessionId, items, checkpoint)),
              runId,
              eventIds: claimed.map((event) => event.id),
              isReadTool: (name) => this.tools.find(name)?.toolClass === 'read',
            },
      ),
      context: new AgentRunContext(
        {
          event: scope,
          runId,
          now,
          timezone: mode.timezone,
          replyTo: replyTo ?? this.config.defaultReplyTo,
          memoryAccess: mode.routine?.memoryAccess ?? FULL_MEMORY_ACCESS,
          toolConfig: agent.version.toolConfig,
          toolOutputBytes: limits.window.toolOutputBytes,
          dreaming,
          personSpoke: mode.routine === null && extractionMessagesOf(claimed).length > 0,
        },
        {
          memory: this.memory,
          timers: this.timers,
          session: {
            range: (fromSeq, toSeq, otherSession) =>
              otherSession === null
                ? this.sessions.readRange(sessionId, fromSeq, toSeq)
                : this.sessions.readAgentRange(scope.agentId, otherSession, fromSeq, toSeq),
            resultOf: (callId) => this.sessions.resultOf(sessionId, callId),
            search: (query, limit) =>
              dreaming
                ? this.sessions.searchAgent(scope.agentId, scope.conversationId, query, limit)
                : this.sessions.search(sessionId, query, limit),
          },
          newId: randomUUID,
        },
      ),
    };
  }

  private async executeGuarded(frame: RunFrame, execute: () => Promise<RunOutcome>): Promise<RunResult> {
    const eventIds = frame.claimed.map((event) => event.id);
    const hardAbort = setTimeout(() => {
      frame.abort.abort(new RunAbort('duration'));
    }, hardAbortAfterMs(this.runLimitsFor(frame.routine, frame.limits, frame.dreaming)));
    const stopWatch = this.watchStops(frame);
    try {
      const outcome = await execute();
      clearInterval(stopWatch);
      const stoppedLate =
        !frame.abort.signal.aborted &&
        (await this.stops.consumeFor(frame.scope.conversationId, frame.scope.agentId, frame.startedAt));
      return await this.apply(frame, stoppedLate ? { kind: 'aborted', reason: 'stop' } : outcome);
    } catch (error: unknown) {
      const abort = planAbort(
        maxAttemptsOf(frame.claimed.map((event) => event.attempts)),
        this.config.runMaxAttempts,
      );
      this.logger.error(
        `run aborted run=${frame.runId} agent=${frame.scope.agentId} next=${abort.kind}`,
        error instanceof Error ? error.stack : error,
      );
      if (abort.kind === 'fail') {
        await this.failRun(frame, eventIds);
        return 'failed';
      }
      const conflictCuts: ReadonlyArray<RunCut> =
        error instanceof MemoryConflictError ? [{ kind: 'memoryConflict', detail: error.paths.join(', ') }] : [];
      await this.recordUsage(frame, 'retry', this.db, conflictCuts);
      await this.inbox.release(eventIds);
      await this.trigger.triggerRetry(frame.context.inboxKey, RETRY_DELAY_MS);
      return 'retry';
    } finally {
      clearTimeout(hardAbort);
      clearInterval(stopWatch);
    }
  }

  private watchStops(frame: RunFrame): ReturnType<typeof setInterval> {
    let checking = false;
    return setInterval(() => {
      if (checking || frame.abort.signal.aborted) {
        return;
      }
      checking = true;
      void this.stops
        .consumeFor(frame.scope.conversationId, frame.scope.agentId, frame.startedAt)
        .then((stopped) => {
          if (stopped) {
            frame.abort.abort(new RunAbort('stop'));
          }
        })
        .catch((error: unknown) => {
          this.logger.warn(`stop check failed run=${frame.runId}: ${error instanceof Error ? error.message : String(error)}`);
        })
        .finally(() => {
          checking = false;
        });
    }, STOP_POLL_MS);
  }

  private async abortRun(frame: RunFrame, reason: RunAbortReason): Promise<void> {
    const eventIds = frame.claimed.map((event) => event.id);
    const plan = planAbortedRun(reason, frame.meter.costUsd(), this.budgetOf(frame.limits), frame.resuming);
    const notices = budgetNoticeDrafts([plan.notice], frame.context.replyTo);
    await this.db.transaction(async (tx) => {
      switch (plan.events) {
        case 'release':
          await this.inbox.releaseWith(tx, eventIds);
          break;
        case 'cancel':
          await this.inbox.markCancelled(tx, eventIds);
          break;
        case 'done':
          await this.inbox.markDone(tx, eventIds);
          break;
      }
      const nextState = planSessionState({
        deferredState: null,
        pause: plan.pause,
        resuming: frame.resuming,
        clearsPause: frame.clearsPause,
      });
      if (nextState !== null) {
        await this.sessions.setState(tx, frame.sessionId, nextState);
      }
      await this.outbox.insertDrafts(
        tx,
        frame.scope,
        frame.runId,
        notices,
        { name: frame.agent.identity.displayName, avatarUrl: frame.agent.identity.avatarUrl },
        notifiesOnFailure(frame.claimed),
        false,
      );
      await this.recordUsage(frame, plan.outcome, tx, [plan.cut]);
    });
    if (notices.length > 0) {
      await this.trigger.triggerDispatch();
    }
    this.logger.warn(`run aborted reason=${reason} run=${frame.runId} agent=${frame.scope.agentId}`);
  }

  private async apply(frame: RunFrame, outcome: RunOutcome): Promise<RunResult> {
    const { scope, runId, claimed } = frame;
    const eventIds = claimed.map((event) => event.id);
    const plan = planRunOutcome(
      outcome,
      maxAttemptsOf(claimed.map((event) => event.attempts)),
      this.config.runMaxAttempts,
    );
    const guarded = planGuardOutcome(
      {
        stop: frame.guard.stop(),
        releaseNotices: frame.guard.releaseNotices(),
        monthSpentBeforeUsd: frame.guard.monthSpentBeforeUsd,
        runCostUsd: frame.meter.costUsd(),
      },
      this.budgetOf(frame.limits),
    );
    const notices = budgetNoticeDrafts(guarded.notices, frame.context.replyTo);
    switch (plan.kind) {
      case 'commit': {
        const drafts = guarded.dropRepeatedDrafts ? distinctDrafts(plan.drafts) : plan.drafts;
        await this.commit(
          frame,
          { ...plan, drafts },
          notices,
          null,
          finishedOutcome(guarded.outcome, drafts.length),
          guarded.pause,
        );
        this.logger.log(
          `run ${guarded.label} run=${runId} agent=${scope.agentId} outbox=${String(drafts.length)} memory=${String(plan.memoryWrites.length)} timers=${String(plan.timerOps.length)} cost=${frame.meter.costUsd().toFixed(6)}${plan.note ? ` note=${plan.note}` : ''}`,
        );
        return 'committed';
      }
      case 'defer': {
        const deferral = planDeferral(
          plan.state,
          plan.requests,
          plan.requests.map(() => approvalIdOf(randomUUID())),
          frame.context.replyTo,
          new Date(),
          APPROVAL_TTL_MS,
          (request) => this.agent.describeApproval(request),
          frame.agent.version.id,
          frame.routine?.id ?? null,
          plan.effects.deliveryWrites,
        );
        await this.commit(frame, plan.effects, [...notices, ...deferral.drafts], deferral, 'deferred', null);
        this.logger.log(
          `run deferred run=${runId} agent=${scope.agentId} approvals=${plan.requests.map((request) => request.toolName).join(',')}`,
        );
        return 'committed';
      }
      case 'retry':
        await this.recordUsage(frame, 'retry');
        await this.inbox.release(eventIds);
        await this.trigger.triggerRetry(frame.context.inboxKey, RETRY_DELAY_MS);
        this.logger.warn(`run retry run=${runId} agent=${scope.agentId} reason=${plan.reason}`);
        return 'retry';
      case 'fail':
        await this.failRun(frame, eventIds);
        this.logger.error(`run failed run=${runId} agent=${scope.agentId} reason=${plan.reason}`);
        return 'failed';
      case 'abort':
        await this.abortRun(frame, plan.reason);
        return 'committed';
      default:
        return assertNever(plan);
    }
  }

  private async failRun(frame: RunFrame, eventIds: ReadonlyArray<EventId>): Promise<void> {
    const notices = frame.clearsPause ? budgetNoticeDrafts([releaseFailedNotice], frame.context.replyTo) : [];
    await this.db.transaction(async (tx) => {
      if (frame.resuming) {
        await this.sessions.setPending(tx, frame.sessionId, null);
      }
      await this.inbox.markFailedWith(tx, eventIds);
      await this.outbox.insertDrafts(
        tx,
        frame.scope,
        frame.runId,
        notices,
        { name: frame.agent.identity.displayName, avatarUrl: frame.agent.identity.avatarUrl },
        notifiesOnFailure(frame.claimed),
        false,
      );
      await this.recordUsage(frame, 'failed', tx);
    });
    if (notices.length > 0) {
      await this.trigger.triggerDispatch();
    }
  }

  private async commit(
    frame: RunFrame,
    effects: StagedEffects,
    systemDrafts: ReadonlyArray<OutboxDraft>,
    deferral: Readonly<{ approvals: ReturnType<typeof planDeferral>['approvals']; pendingState: string }> | null,
    outcome: RunUsageOutcome,
    pause: PauseReason | null,
  ): Promise<void> {
    const { scope, runId, sessionId, claimed, session, context } = frame;
    const extraction = this.extractionFor(frame, outcome);
    const extracts = await this.db.transaction(async (tx) => {
      await session.commit(tx);
      await this.outbox.insertDrafts(
        tx,
        scope,
        runId,
        effects.drafts,
        { name: frame.agent.identity.displayName, avatarUrl: frame.agent.identity.avatarUrl },
        notifiesOnFailure(claimed),
      );
      await this.outbox.insertDrafts(
        tx,
        scope,
        runId,
        systemDrafts,
        { name: frame.agent.identity.displayName, avatarUrl: frame.agent.identity.avatarUrl },
        notifiesOnFailure(claimed),
        false,
      );
      await this.writeMemory(tx, context.writeScope(), context.versioned(effects.memoryWrites), sessionId);
      switch (deliveryWritesTarget(effects.drafts.length, outcome)) {
        case 'pending':
          await this.pendingWrites.insert(
            tx,
            runId,
            context.writeScope(),
            context.versionedAfter(effects.deliveryWrites, effects.memoryWrites, new Date()),
            randomUUID,
          );
          break;
        case 'memory':
          await this.writeMemory(
            tx,
            context.writeScope(),
            context.versionedAfter(effects.deliveryWrites, effects.memoryWrites, new Date()),
            sessionId,
          );
          break;
        case 'carry':
        case 'drop':
          break;
      }
      await this.timers.applyOps(tx, scope, effects.timerOps);
      if (deferral !== null) {
        await this.approvals.insert(tx, scope, sessionId, deferral.approvals);
      }
      const nextState = planSessionState({
        deferredState: deferral?.pendingState ?? null,
        pause,
        resuming: frame.resuming,
        clearsPause: frame.clearsPause,
      });
      if (nextState !== null) {
        await this.sessions.setState(tx, sessionId, nextState);
      }
      await this.inbox.markDone(tx, claimed.map((event) => event.id));
      await this.recordUsage(frame, outcome, tx);
      return extraction === null ? false : this.inbox.insert(extraction, eventIdOf(randomUUID()), tx);
    });
    if (effects.drafts.length + systemDrafts.length > 0) {
      await this.trigger.triggerDispatch();
    }
    if (extracts) {
      await this.trigger.triggerRun(context.inboxKey, RUN_PRIORITY.routine);
    }
    await this.maybeCompact(frame);
    for (const op of effects.timerOps) {
      if (op.kind === 'create') {
        await this.trigger.triggerTickAt(op.timer.id, op.timer.dueAt, new Date());
      }
    }
  }

  private async writeMemory(
    executor: Executor,
    scope: ReturnType<AgentRunContext['writeScope']>,
    writes: ReturnType<AgentRunContext['versioned']>,
    sessionId: SessionId | null = null,
  ): Promise<void> {
    const conflicts = await this.memory.writeAllGuarded(executor, scope, writes, randomUUID, sessionId);
    if (conflicts.length > 0) {
      throw new MemoryConflictError(conflicts);
    }
  }

  private runOptions(frame: RunFrame, preferences: string | null): RunOptions {
    return {
      meter: frame.meter,
      guard: frame.guard,
      signal: frame.abort.signal,
      readOnly: frame.readOnly,
      routineScope: frame.routine === null ? null : routineScopeOf(frame.routine, this.config.defaultReplyTo),
      dreaming: frame.dreaming,
      preferences,
    };
  }

  private runLimitsFor(routine: Routine | null, limits: AgentLimits, dreaming: boolean): RunLimits {
    return {
      maxTurns: dreaming ? DREAM_MAX_TURNS : limits.maxTurns,
      maxDurationMs: routine?.maxDurationMs ?? limits.maxDurationMs,
    };
  }

  private budgetOf(limits: AgentLimits): BudgetLimits {
    return { ...this.config.budget, perRunUsd: limits.perRunUsd, autoReleases: limits.autoReleases };
  }

  private async routineCap(routine: Routine | null): Promise<number | null> {
    if (routine === null) {
      return null;
    }
    const recent = await this.usage.recentRoutineCosts(routine.id, ROUTINE_BUDGET_SAMPLE);
    return routineSpendCap(routine, recent, this.config.routineBudgetFloorUsd);
  }

  private meterFor(alias: ModelAlias): RunMeter {
    const model = modelNameFor(alias, this.config);
    const price = priceOf(model);
    if (!price.ok) {
      throw new Error(`No price for model ${model}; the config should have rejected it`);
    }
    return new RunMeter(model, price.value);
  }

  private async recordUsage(
    frame: RunFrame,
    outcome: RunUsageOutcome,
    executor: Executor = this.db,
    extraCuts: ReadonlyArray<RunCut> = [],
  ): Promise<void> {
    const occurrence = routineOccurrenceOf(frame.claimed);
    const receipt = usageReceipt(
      {
        id: randomUUID(),
        runId: frame.runId,
        orgId: frame.scope.orgId,
        agentId: frame.scope.agentId,
        agentVersionId: frame.agent.version.id,
        conversationId: frame.scope.conversationId,
        originEventId: orderBatch(frame.claimed)[0]?.id ?? null,
        model: frame.meter.model,
        initiator: initiatorOf(frame.claimed),
        routineId: occurrence?.routineId ?? null,
        occurrenceDueAt: occurrence?.dueAt ?? null,
      },
      frame.meter.totals(),
      frame.meter.costUsd(),
      Date.now() - frame.startedAt.getTime(),
      outcome,
      [...frame.guard.cuts(), ...extraCuts],
    );
    await this.usage.insert(receipt, executor);
  }

  private readonly describe: DescribeEvent = (event) => {
    const handler = this.router.find(event.kind);
    if (!handler) {
      return err({ kind: 'unknownEventKind', eventId: event.id, eventKind: event.kind });
    }
    return handler.describe(event);
  };
}
