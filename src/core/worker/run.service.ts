import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AgentService } from '../agent/agent.service';
import { AgentRunContext } from '../agent/run-context';
import {
  APPROVAL_DECIDED,
  APPROVAL_TTL_MS,
  approvalMessage,
  parseApprovalDecided,
  planResume,
} from '../approval/approval.core';
import { ApprovalRepository } from '../approval/approval.repository';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { DB, type Database } from '../db/db.module';
import { buildRunInput, type BuildRunInputError, type DescribeEvent } from '../inbox/inbox.core';
import { InboxRepository } from '../inbox/inbox.repository';
import type { InboxEvent, ReplyTarget } from '../inbox/inbox.types';
import { buildMemoryPreamble, STARTUP_PATHS } from '../memory/memory.core';
import { MemoryRepository } from '../memory/memory.repository';
import { OutboxRepository } from '../outbox/outbox.repository';
import { EventRouter } from '../registry/event.router';
import { TimerRepository } from '../scheduler/timer.repository';
import { PostgresSession } from '../session/postgres-session';
import { SessionRepository } from '../session/session.repository';
import { assertNever } from '../shared/assert-never';
import { err } from '../shared/result';
import { TriggerService } from '../trigger/trigger.service';
import { UserLockService } from './user-lock.service';
import {
  decodePendingState,
  maxAttemptsOf,
  planAbort,
  planDeferral,
  planRunOutcome,
  type PendingState,
  type RunOutcome,
  type StagedEffects,
} from './worker.core';

const RETRY_DELAY_MS = 5_000;

const describeNow = (now: Date, timezone: string): string =>
  `Agora: ${now.toISOString()} (${now.toLocaleString('pt-BR', { timeZone: timezone })} em ${timezone}).`;

export type RunResult = 'idle' | 'committed' | 'retry' | 'failed';

type RunFrame = Readonly<{
  userId: string;
  runId: string;
  sessionId: string;
  claimed: ReadonlyArray<InboxEvent>;
  session: PostgresSession;
  context: AgentRunContext;
  resuming: boolean;
}>;

const describeInputError = (error: BuildRunInputError): string => {
  switch (error.kind) {
    case 'emptyBatch':
      return 'empty batch';
    case 'unknownEventKind':
      return `unknown event kind ${error.eventKind} (event ${error.eventId})`;
    case 'invalidPayload':
      return `invalid payload for event ${error.eventId}: ${error.reason}`;
  }
};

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
    private readonly router: EventRouter,
    private readonly agent: AgentService,
    private readonly locks: UserLockService,
    private readonly trigger: TriggerService,
  ) {}

  async processUser(userId: string): Promise<void> {
    const locked = await this.locks.withUserLock(userId, () => this.drainInbox(userId));
    if (!locked.ok) {
      this.logger.log(`run skipped user=${userId}: another worker holds the lock`);
    }
  }

  private async drainInbox(userId: string): Promise<void> {
    for (;;) {
      const result = await this.runOnce(userId);
      if (result !== 'committed' && result !== 'failed') {
        return;
      }
    }
  }

  private async runOnce(userId: string): Promise<RunResult> {
    const runId = randomUUID();
    const open = await this.sessions.openStateFor(userId);
    if (open.pendingState !== null) {
      return this.runAwaitingApproval(userId, runId, open.id, open.pendingState);
    }
    return this.runFresh(userId, runId, open.id);
  }

  private async runFresh(userId: string, runId: string, sessionId: string): Promise<RunResult> {
    const all = await this.inbox.claimPending(userId, runId);
    if (all.length === 0) {
      return 'idle';
    }
    const staleDecisions = all.filter((event) => event.kind === APPROVAL_DECIDED);
    const claimed = all.filter((event) => event.kind !== APPROVAL_DECIDED);
    if (staleDecisions.length > 0) {
      await this.inbox.markDone(this.db, staleDecisions.map((event) => event.id));
      this.logger.warn(`approval decisions ignored (nothing pending) user=${userId} count=${String(staleDecisions.length)}`);
    }
    if (claimed.length === 0) {
      return 'committed';
    }
    const eventIds = claimed.map((event) => event.id);
    this.logger.log(`run start run=${runId} user=${userId} events=${String(claimed.length)}`);
    const input = buildRunInput(claimed, this.describe);
    if (!input.ok) {
      await this.inbox.markFailed(eventIds);
      this.logger.error(`run failed run=${runId} reason=${describeInputError(input.error)}`);
      return 'failed';
    }
    const now = new Date();
    const frame = this.frame(userId, runId, sessionId, claimed, input.value.replyTo, now, false);
    return this.guard(frame, async () => {
      const preamble = buildMemoryPreamble(await this.memory.load(userId, STARTUP_PATHS));
      return this.agent.execute(
        preamble,
        `${describeNow(now, this.config.defaultTimezone)}\n${input.value.text}`,
        frame.session,
        frame.context,
      );
    });
  }

  private async runAwaitingApproval(
    userId: string,
    runId: string,
    sessionId: string,
    rawPending: string,
  ): Promise<RunResult> {
    const pending = decodePendingState(rawPending);
    if (pending === null) {
      await this.sessions.setPending(this.db, sessionId, null);
      this.logger.error(`pending state unreadable, cleared session=${sessionId}`);
      return 'committed';
    }
    const claimed = await this.inbox.claimPending(userId, runId, [APPROVAL_DECIDED]);
    const replyTo = await this.consumeDecisions(claimed, sessionId, pending);
    const plan = planResume(await this.approvals.forCalls(sessionId, pending.callIds));
    if (plan.kind === 'wait') {
      if (claimed.length === 0) {
        return 'idle';
      }
      await this.inbox.markDone(this.db, claimed.map((event) => event.id));
      this.logger.log(`approval recorded user=${userId} pending=${String(plan.pending)}`);
      return 'committed';
    }
    this.logger.log(`run resume run=${runId} user=${userId} decisions=${String(plan.verdicts.size)}`);
    const frame = this.frame(userId, runId, sessionId, claimed, replyTo, new Date(), true);
    return this.guard(frame, () => this.agent.resume(pending.state, plan.verdicts, frame.session, frame.context));
  }

  private async consumeDecisions(
    claimed: ReadonlyArray<InboxEvent>,
    sessionId: string,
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
    userId: string,
    runId: string,
    sessionId: string,
    claimed: ReadonlyArray<InboxEvent>,
    replyTo: ReplyTarget | null,
    now: Date,
    resuming: boolean,
  ): RunFrame {
    return {
      userId,
      runId,
      sessionId,
      claimed,
      resuming,
      session: new PostgresSession(sessionId, this.sessions),
      context: new AgentRunContext(
        { userId, runId, now, timezone: this.config.defaultTimezone, replyTo: replyTo ?? this.config.defaultReplyTo },
        { memory: this.memory, timers: this.timers, newId: randomUUID },
      ),
    };
  }

  private async guard(frame: RunFrame, execute: () => Promise<RunOutcome>): Promise<RunResult> {
    const eventIds = frame.claimed.map((event) => event.id);
    try {
      return await this.apply(frame, await execute());
    } catch (error: unknown) {
      const abort = planAbort(
        maxAttemptsOf(frame.claimed.map((event) => event.attempts)),
        this.config.runMaxAttempts,
      );
      this.logger.error(
        `run aborted run=${frame.runId} user=${frame.userId} next=${abort.kind}`,
        error instanceof Error ? error.stack : error,
      );
      if (abort.kind === 'fail') {
        await this.db.transaction(async (tx) => {
          if (frame.resuming) {
            await this.sessions.setPending(tx, frame.sessionId, null);
          }
          await this.inbox.markFailedWith(tx, eventIds);
        });
        return 'failed';
      }
      await this.inbox.release(eventIds);
      await this.trigger.triggerRetry(frame.userId, RETRY_DELAY_MS);
      return 'retry';
    }
  }

  private async apply(frame: RunFrame, outcome: RunOutcome): Promise<RunResult> {
    const { userId, runId, sessionId, claimed } = frame;
    const eventIds = claimed.map((event) => event.id);
    const plan = planRunOutcome(
      outcome,
      maxAttemptsOf(claimed.map((event) => event.attempts)),
      this.config.runMaxAttempts,
    );
    switch (plan.kind) {
      case 'commit':
        await this.commit(frame, plan, null);
        this.logger.log(
          `run done run=${runId} user=${userId} outbox=${String(plan.drafts.length)} memory=${String(plan.memoryWrites.length)} timers=${String(plan.timerOps.length)}${plan.note ? ` note=${plan.note}` : ''}`,
        );
        return 'committed';
      case 'defer': {
        const deferral = planDeferral(
          plan.state,
          plan.requests,
          plan.requests.map(() => randomUUID()),
          frame.context.replyTo,
          new Date(),
          APPROVAL_TTL_MS,
          approvalMessage,
        );
        await this.commit(
          frame,
          { ...plan.effects, drafts: [...plan.effects.drafts, ...deferral.drafts] },
          deferral,
        );
        this.logger.log(
          `run deferred run=${runId} user=${userId} approvals=${plan.requests.map((request) => request.toolName).join(',')}`,
        );
        return 'committed';
      }
      case 'retry':
        await this.inbox.release(eventIds);
        await this.trigger.triggerRetry(userId, RETRY_DELAY_MS);
        this.logger.warn(`run retry run=${runId} user=${userId} reason=${plan.reason}`);
        return 'retry';
      case 'fail':
        await this.db.transaction(async (tx) => {
          if (frame.resuming) {
            await this.sessions.setPending(tx, sessionId, null);
          }
          await this.inbox.markFailedWith(tx, eventIds);
        });
        this.logger.error(`run failed run=${runId} user=${userId} reason=${plan.reason}`);
        return 'failed';
      default:
        return assertNever(plan);
    }
  }

  private async commit(
    frame: RunFrame,
    effects: StagedEffects,
    deferral: Readonly<{ approvals: ReturnType<typeof planDeferral>['approvals']; pendingState: string }> | null,
  ): Promise<void> {
    const { userId, runId, sessionId, claimed, session } = frame;
    await this.db.transaction(async (tx) => {
      await session.commit(tx);
      await this.outbox.insertDrafts(tx, userId, runId, effects.drafts);
      await this.memory.upsert(tx, userId, effects.memoryWrites);
      await this.timers.applyOps(tx, userId, effects.timerOps);
      if (deferral !== null) {
        await this.approvals.insert(tx, userId, sessionId, deferral.approvals);
        await this.sessions.setPending(tx, sessionId, deferral.pendingState);
      } else if (frame.resuming) {
        await this.sessions.setPending(tx, sessionId, null);
      }
      await this.inbox.markDone(tx, claimed.map((event) => event.id));
    });
    if (effects.drafts.length > 0) {
      await this.trigger.triggerDispatch();
    }
    for (const op of effects.timerOps) {
      if (op.kind === 'create') {
        await this.trigger.triggerTickAt(op.timer.id, op.timer.dueAt, new Date());
      }
    }
  }

  private readonly describe: DescribeEvent = (event) => {
    const handler = this.router.find(event.kind);
    if (!handler) {
      return err({ kind: 'unknownEventKind', eventId: event.id, eventKind: event.kind });
    }
    return handler.describe(event);
  };
}
