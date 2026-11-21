import { Injectable } from '@nestjs/common';
import type { EventHandler } from './inbox.types';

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
