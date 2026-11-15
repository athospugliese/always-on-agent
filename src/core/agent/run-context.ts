import type { ReplyTarget } from '../inbox/inbox.types';
import type { OutboxDraft } from '../outbox/outbox.core';

export class AgentRunContext {
  private readonly drafts: OutboxDraft[] = [];

  constructor(
    readonly userId: string,
    readonly runId: string,
    readonly replyTo: ReplyTarget | null,
  ) {}

  queue(draft: OutboxDraft): void {
    this.drafts.push(draft);
  }

  queuedDrafts(): ReadonlyArray<OutboxDraft> {
    return [...this.drafts];
  }
}
