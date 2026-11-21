import type { AgentInputItem, Session } from '@openai/agents';
import type { Executor } from '../db/db.module';
import type { SessionRepository } from './session.repository';
import type { SessionId } from '../shared/ids';
import { sliceFromSummary } from './window.core';
import { checkpointOf, onlyReadTools, type Checkpoint } from './checkpoint.core';

export type CheckpointPolicy = Readonly<{
  write: (items: ReadonlyArray<AgentInputItem>, checkpoint: Checkpoint) => Promise<void>;
  runId: string;
  eventIds: ReadonlyArray<string>;
  isReadTool: (name: string) => boolean;
}>;

export class PostgresSession implements Session {
  private persisted: ReadonlyArray<AgentInputItem> | null = null;
  private staged: ReadonlyArray<AgentInputItem> = [];
  private hiddenPersisted = 0;
  private cleared = false;
  private transientTexts: ReadonlySet<string> = new Set();
  private checkpointing: boolean;
  private turns = 0;
  private checkpointed = 0;
  private unsavedSkip = 0;

  constructor(
    private readonly sessionId: SessionId,
    private readonly repository: SessionRepository,
    private readonly policy: CheckpointPolicy | null = null,
  ) {
    this.checkpointing = policy !== null;
  }

  getSessionId(): Promise<string> {
    return Promise.resolve(this.sessionId);
  }

  async getItems(limit?: number): Promise<AgentInputItem[]> {
    const all = [...(await this.visiblePersisted()), ...this.staged];
    return limit === undefined ? all : all.slice(-limit);
  }

  excludeFromHistory(text: string): void {
    this.transientTexts = new Set([...this.transientTexts, text]);
  }

  addItems(items: AgentInputItem[]): Promise<void> {
    const kept = items.filter((item) => !this.isTransient(item));
    const skip = Math.min(this.unsavedSkip, kept.length);
    this.unsavedSkip -= skip;
    this.staged = [...this.staged, ...kept.slice(skip)];
    return Promise.resolve();
  }

  async checkpointTurn(runItems: ReadonlyArray<AgentInputItem>): Promise<void> {
    const { policy } = this;
    if (policy === null || !this.checkpointing) {
      return;
    }
    const kept = runItems.filter((item) => !this.isTransient(item));
    const delta = kept.slice(this.checkpointed);
    if (delta.length === 0) {
      return;
    }
    if (!onlyReadTools(delta, policy.isReadTool)) {
      this.checkpointing = false;
      return;
    }
    this.turns += 1;
    await policy.write(delta, checkpointOf(policy.runId, policy.eventIds, this.turns));
    this.checkpointed += delta.length;
    this.unsavedSkip += delta.length;
    this.persisted = [...(await this.visiblePersisted()), ...delta];
  }

  async popItem(): Promise<AgentInputItem | undefined> {
    const lastStaged = this.staged.at(-1);
    if (lastStaged !== undefined) {
      this.staged = this.staged.slice(0, -1);
      return lastStaged;
    }
    const lastPersisted = (await this.visiblePersisted()).at(-1);
    if (lastPersisted !== undefined) {
      this.hiddenPersisted += 1;
    }
    return lastPersisted;
  }

  clearSession(): Promise<void> {
    this.staged = [];
    this.cleared = true;
    return Promise.resolve();
  }

  async commit(executor: Executor): Promise<void> {
    await this.repository.append(executor, this.sessionId, this.staged);
    this.persisted = [...(await this.visiblePersisted()), ...this.staged];
    this.staged = [];
    this.hiddenPersisted = 0;
    this.cleared = false;
  }

  private isTransient(item: AgentInputItem): boolean {
    return 'role' in item && item.role === 'user' && typeof item.content === 'string' && this.transientTexts.has(item.content);
  }

  private async visiblePersisted(): Promise<ReadonlyArray<AgentInputItem>> {
    if (this.cleared) {
      return [];
    }
    this.persisted ??= sliceFromSummary(await this.repository.loadItems(this.sessionId));
    return this.persisted.slice(0, this.persisted.length - this.hiddenPersisted);
  }
}
