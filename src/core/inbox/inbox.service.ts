import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { TriggerService } from '../trigger/trigger.service';
import { needsControlClassification } from '../control/control.core';
import { inboxKeyOf, runPriorityOf } from './inbox.core';
import { InboxRepository } from './inbox.repository';
import type { NewEvent } from './inbox.types';
import { eventIdOf } from '../shared/ids';

export type EnqueueOutcome = 'enqueued' | 'duplicate';

@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);

  constructor(
    private readonly repository: InboxRepository,
    private readonly trigger: TriggerService,
  ) {}

  async enqueue(event: NewEvent): Promise<EnqueueOutcome> {
    const id = eventIdOf(randomUUID());
    const inserted = await this.repository.insert(event, id);
    const key = inboxKeyOf(event.scope);
    if (!inserted) {
      this.logger.log(`event duplicate agent=${key.agentId} source=${event.source} sourceId=${event.sourceId}`);
      return 'duplicate';
    }
    this.logger.log(
      `event enqueued agent=${key.agentId} conversation=${key.conversationId} source=${event.source} kind=${event.kind}`,
    );
    if (needsControlClassification(event)) {
      await this.trigger.triggerControl(id);
    } else {
      await this.trigger.triggerRun(key, runPriorityOf(event));
    }
    return 'enqueued';
  }
}
