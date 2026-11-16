import { Processor, WorkerHost } from '@nestjs/bullmq';
import { TIMERS_QUEUE } from '../trigger/trigger.service';
import { SchedulerService } from './scheduler.service';

@Processor(TIMERS_QUEUE, { lockDuration: 10_000, stalledInterval: 5_000 })
export class SchedulerProcessor extends WorkerHost {
  constructor(private readonly scheduler: SchedulerService) {
    super();
  }

  async process(): Promise<void> {
    await this.scheduler.tick(new Date());
  }
}
