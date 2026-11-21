import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { CLASSIFY_JOB, CONTROL_QUEUE, type ControlJobData } from '../trigger/trigger.service';
import { ControlService } from './control.service';
import { eventIdOf } from '../shared/ids';

@Processor(CONTROL_QUEUE, { concurrency: 5, lockDuration: 30_000 })
export class ControlProcessor extends WorkerHost {
  constructor(private readonly control: ControlService) {
    super();
  }

  async process(job: Job<ControlJobData>): Promise<void> {
    if (job.name !== CLASSIFY_JOB) {
      throw new Error(`Unknown job ${job.name}`);
    }
    await this.control.classify(eventIdOf(job.data.eventId));
  }
}
