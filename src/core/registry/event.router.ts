import { Injectable } from '@nestjs/common';
import type { EventInput, InboxEvent } from '../inbox/inbox.types';
import type { Result } from '../shared/result';
import type { EventId } from '../shared/ids';

export type EventDescribeError = Readonly<{ kind: 'invalidPayload'; eventId: EventId; reason: string }>;

export interface EventHandler {
  readonly kind: string;
  describe(event: InboxEvent): Result<EventInput, EventDescribeError>;
}

@Injectable()
export class EventRouter {
  private readonly handlers = new Map<string, EventHandler>();

  register(handler: EventHandler): void {
    if (this.handlers.has(handler.kind)) {
      throw new Error(`Event handler already registered for kind ${handler.kind}`);
    }
    this.handlers.set(handler.kind, handler);
  }

  find(kind: string): EventHandler | undefined {
    return this.handlers.get(kind);
  }
}
