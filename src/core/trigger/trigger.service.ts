import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

export const RUNS_QUEUE = 'runs';
export const OUTBOX_QUEUE = 'outbox';
export const RUN_JOB = 'run';
export const SWEEP_JOB = 'sweep';
export const DISPATCH_JOB = 'dispatch';

export type RunJobData = Readonly<{ userId: string }>;

export const runJobId = (userId: string): string => `run-${userId}`;

const ephemeral = { removeOnComplete: true, removeOnFail: true } as const;

@Injectable()
export class TriggerService {
  constructor(
    @InjectQueue(RUNS_QUEUE) private readonly runs: Queue,
    @InjectQueue(OUTBOX_QUEUE) private readonly outbox: Queue,
  ) {}

  async triggerRun(userId: string): Promise<void> {
    const data: RunJobData = { userId };
    await this.runs.add(RUN_JOB, data, { jobId: runJobId(userId), ...ephemeral });
  }

  async triggerDispatch(): Promise<void> {
    await this.outbox.add(DISPATCH_JOB, {}, { jobId: DISPATCH_JOB, ...ephemeral });
  }

  async scheduleSweeps(sweepIntervalMs: number, dispatchIntervalMs: number): Promise<void> {
    await this.runs.upsertJobScheduler(SWEEP_JOB, { every: sweepIntervalMs }, { name: SWEEP_JOB, opts: ephemeral });
    await this.outbox.upsertJobScheduler(
      DISPATCH_JOB,
      { every: dispatchIntervalMs },
      { name: DISPATCH_JOB, opts: ephemeral },
    );
  }
}
