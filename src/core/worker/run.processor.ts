import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job } from 'bullmq';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { RUN_JOB, RUNS_QUEUE, SWEEP_JOB, type RunJobData } from '../trigger/trigger.service';
import { RunService } from './run.service';
import { SweepService } from './sweep.service';
import { agentIdOf, conversationIdOf } from '../shared/ids';

@Processor(RUNS_QUEUE, { lockDuration: 10_000, stalledInterval: 5_000 })
export class RunProcessor extends WorkerHost implements OnApplicationBootstrap {
  constructor(
    private readonly runs: RunService,
    private readonly sweeper: SweepService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    super();
  }

  onApplicationBootstrap(): void {
    this.worker.concurrency = this.config.runConcurrency;
  }

  async process(job: Job<RunJobData>): Promise<void> {
    if (job.name === RUN_JOB) {
      await this.runs.processInbox({
        agentId: agentIdOf(job.data.agentId),
        conversationId: conversationIdOf(job.data.conversationId),
      });
      return;
    }
    if (job.name === SWEEP_JOB) {
      await this.sweeper.sweep(new Date());
      return;
    }
    throw new Error(`Unknown job ${job.name}`);
  }
}
