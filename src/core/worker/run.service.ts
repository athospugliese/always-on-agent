import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AgentService } from '../agent/agent.service';
import { AgentRunContext } from '../agent/run-context';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { DB, type Database } from '../db/db.module';
import { buildRunInput, type BuildRunInputError, type DescribeEvent } from '../inbox/inbox.core';
import { InboxRepository } from '../inbox/inbox.repository';
import { buildMemoryPreamble, STARTUP_PATHS } from '../memory/memory.core';
import { MemoryRepository } from '../memory/memory.repository';
import { TimerRepository } from '../scheduler/timer.repository';
import type { InboxEvent } from '../inbox/inbox.types';
import { OutboxRepository } from '../outbox/outbox.repository';
import { EventRouter } from '../registry/event.router';
import { PostgresSession } from '../session/postgres-session';
import { SessionRepository } from '../session/session.repository';
import { assertNever } from '../shared/assert-never';
import { err } from '../shared/result';
import { TriggerService } from '../trigger/trigger.service';
import { UserLockService } from './user-lock.service';
import { maxAttemptsOf, planRunOutcome, type RunOutcome } from './worker.core';

const RETRY_DELAY_MS = 5_000;

const describeNow = (now: Date, timezone: string): string =>
  `Agora: ${now.toISOString()} (${now.toLocaleString('pt-BR', { timeZone: timezone })} em ${timezone}).`;

export type RunResult = 'idle' | 'committed' | 'retry' | 'failed';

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
    const claimed = await this.inbox.claimPending(userId, runId);
    if (claimed.length === 0) {
      return 'idle';
    }
    const eventIds = claimed.map((event) => event.id);
    this.logger.log(`run start run=${runId} user=${userId} events=${String(claimed.length)}`);
    const input = buildRunInput(claimed, this.describe);
    if (!input.ok) {
      await this.inbox.markFailed(eventIds);
      this.logger.error(`run failed run=${runId} reason=${describeInputError(input.error)}`);
      return 'failed';
    }
    const session = new PostgresSession(await this.sessions.openFor(userId), this.sessions);
    const now = new Date();
    const context = new AgentRunContext(
      { userId, runId, now, timezone: this.config.defaultTimezone, replyTo: input.value.replyTo },
      { memory: this.memory, timers: this.timers, newId: randomUUID },
    );
    try {
      const preamble = buildMemoryPreamble(await this.memory.load(userId, STARTUP_PATHS));
      const outcome: RunOutcome = await this.agent.execute(
        preamble,
        `${describeNow(now, this.config.defaultTimezone)}\n${input.value.text}`,
        session,
        context,
      );
      return await this.apply(userId, runId, claimed, session, outcome);
    } catch (error: unknown) {
      await this.inbox.release(eventIds);
      await this.trigger.triggerRetry(userId, RETRY_DELAY_MS);
      this.logger.error(`run aborted run=${runId} user=${userId}`, error instanceof Error ? error.stack : error);
      return 'retry';
    }
  }

  private async apply(
    userId: string,
    runId: string,
    claimed: ReadonlyArray<InboxEvent>,
    session: PostgresSession,
    outcome: RunOutcome,
  ): Promise<RunResult> {
    const eventIds = claimed.map((event) => event.id);
    const plan = planRunOutcome(
      outcome,
      maxAttemptsOf(claimed.map((event) => event.attempts)),
      this.config.runMaxAttempts,
    );
    switch (plan.kind) {
      case 'commit':
        await this.db.transaction(async (tx) => {
          await session.commit(tx);
          await this.outbox.insertDrafts(tx, userId, runId, plan.drafts);
          await this.memory.upsert(tx, userId, plan.memoryWrites);
          await this.timers.applyOps(tx, userId, plan.timerOps);
          await this.inbox.markDone(tx, eventIds);
        });
        this.logger.log(
          `run done run=${runId} user=${userId} outbox=${String(plan.drafts.length)} memory=${String(plan.memoryWrites.length)} timers=${String(plan.timerOps.length)}${plan.note ? ` note=${plan.note}` : ''}`,
        );
        if (plan.drafts.length > 0) {
          await this.trigger.triggerDispatch();
        }
        for (const op of plan.timerOps) {
          if (op.kind === 'create') {
            await this.trigger.triggerTickAt(op.timer.id, op.timer.dueAt, new Date());
          }
        }
        return 'committed';
      case 'retry':
        await this.inbox.release(eventIds);
        await this.trigger.triggerRetry(userId, RETRY_DELAY_MS);
        this.logger.warn(`run retry run=${runId} user=${userId} reason=${plan.reason}`);
        return 'retry';
      case 'fail':
        await this.inbox.markFailed(eventIds);
        this.logger.error(`run failed run=${runId} user=${userId} reason=${plan.reason}`);
        return 'failed';
      default:
        return assertNever(plan);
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
