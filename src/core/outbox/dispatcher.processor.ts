import { Processor, WorkerHost } from '@nestjs/bullmq';
import { OUTBOX_QUEUE } from '../trigger/trigger.service';
import { DispatcherService } from './dispatcher.service';

@Processor(OUTBOX_QUEUE, { lockDuration: 10_000, stalledInterval: 5_000 })
export class DispatcherProcessor extends WorkerHost {
  constructor(private readonly dispatcher: DispatcherService) {
    super();
  }

  async process(): Promise<void> {
    await this.dispatcher.dispatchPending();
  }
}
