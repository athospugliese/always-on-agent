import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { TriggerService } from '../trigger/trigger.service';
import { InboxRepository } from './inbox.repository';
import type { NewEvent } from './inbox.types';

export type EnqueueOutcome = 'enqueued' | 'duplicate';

@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);

  constructor(
    private readonly repository: InboxRepository,
    private readonly trigger: TriggerService,
  ) {}

  async enqueue(event: NewEvent): Promise<EnqueueOutcome> {
    const inserted = await this.repository.insert(event, randomUUID());
    if (!inserted) {
      this.logger.log(`event duplicate source=${event.source} sourceId=${event.sourceId}`);
      return 'duplicate';
    }
    this.logger.log(`event enqueued user=${event.userId} source=${event.source} kind=${event.kind}`);
    await this.trigger.triggerRun(event.userId);
    return 'enqueued';
  }
}
