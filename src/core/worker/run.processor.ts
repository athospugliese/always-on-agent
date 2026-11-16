import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { RUN_JOB, RUNS_QUEUE, SWEEP_JOB, type RunJobData } from '../trigger/trigger.service';
import { RunService } from './run.service';
import { SweepService } from './sweep.service';

@Processor(RUNS_QUEUE, { lockDuration: 10_000, stalledInterval: 5_000 })
export class RunProcessor extends WorkerHost {
  constructor(
    private readonly runs: RunService,
    private readonly sweeper: SweepService,
  ) {
    super();
  }

  async process(job: Job<RunJobData>): Promise<void> {
    if (job.name === RUN_JOB) {
      await this.runs.processUser(job.data.userId);
      return;
    }
    if (job.name === SWEEP_JOB) {
      await this.sweeper.sweep(new Date());
      return;
    }
    throw new Error(`Unknown job ${job.name}`);
  }
}
