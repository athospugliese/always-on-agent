import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { RUN_PRIORITY, runJobId, type RunPriority } from '../inbox/inbox.core';
import type { InboxKey } from '../inbox/inbox.types';

export const RUNS_QUEUE = 'runs';
export const OUTBOX_QUEUE = 'outbox';
export const RUN_JOB = 'run';
export const SWEEP_JOB = 'sweep';
export const DISPATCH_JOB = 'dispatch';
export const TIMERS_QUEUE = 'timers';
export const TICK_JOB = 'tick';

export type RunJobData = InboxKey;

const TICK_INTERVAL_MS = 15_000;

const ephemeral = { removeOnComplete: true, removeOnFail: true } as const;

@Injectable()
export class TriggerService {
  private readonly logger = new Logger(TriggerService.name);

  constructor(
    @InjectQueue(RUNS_QUEUE) private readonly runs: Queue,
    @InjectQueue(OUTBOX_QUEUE) private readonly outbox: Queue,
    @InjectQueue(TIMERS_QUEUE) private readonly timers: Queue,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async triggerRun(key: InboxKey, priority: RunPriority = RUN_PRIORITY.recovery): Promise<void> {
    const data: RunJobData = key;
    const jobId = runJobId(key);
    await this.runs.add(RUN_JOB, data, { jobId, delay: this.config.runTriggerDelayMs, priority, ...ephemeral });
    await this.raisePriority(jobId, priority);
  }

  async triggerRetry(key: InboxKey, delayMs: number): Promise<void> {
    const data: RunJobData = key;
    await this.runs.add(RUN_JOB, data, {
      jobId: `${runJobId(key)}-retry`,
      delay: delayMs,
      priority: RUN_PRIORITY.recovery,
      ...ephemeral,
    });
  }

  private async raisePriority(jobId: string, priority: RunPriority): Promise<void> {
    const queued = await this.runs.getJob(jobId);
    if (queued === undefined || queued.priority <= priority) {
      return;
    }
    try {
      await queued.changePriority({ priority });
    } catch (error: unknown) {
      this.logger.debug(`priority not raised job=${jobId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async triggerDispatch(): Promise<void> {
    await this.outbox.add(DISPATCH_JOB, {}, { jobId: DISPATCH_JOB, ...ephemeral });
  }

  async triggerTickAt(timerId: string, dueAt: Date, now: Date): Promise<void> {
    await this.timers.add(
      TICK_JOB,
      {},
      { jobId: `${TICK_JOB}-${timerId}-${String(dueAt.getTime())}`, delay: Math.max(0, dueAt.getTime() - now.getTime()), ...ephemeral },
    );
  }

  async scheduleSweeps(sweepIntervalMs: number, dispatchIntervalMs: number): Promise<void> {
    await this.timers.upsertJobScheduler(TICK_JOB, { every: TICK_INTERVAL_MS }, { name: TICK_JOB, opts: ephemeral });
    await this.runs.upsertJobScheduler(SWEEP_JOB, { every: sweepIntervalMs }, { name: SWEEP_JOB, opts: ephemeral });
    await this.outbox.upsertJobScheduler(
      DISPATCH_JOB,
      { every: dispatchIntervalMs },
      { name: DISPATCH_JOB, opts: ephemeral },
    );
  }
}
