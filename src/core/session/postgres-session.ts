import type { AgentInputItem, Session } from '@openai/agents';
import type { Executor } from '../db/db.module';
import type { SessionRepository } from './session.repository';
import type { SessionId } from '../shared/ids';

export class PostgresSession implements Session {
  private persisted: ReadonlyArray<AgentInputItem> | null = null;
  private staged: ReadonlyArray<AgentInputItem> = [];
  private removedPersisted = 0;
  private cleared = false;
  private transientTexts: ReadonlySet<string> = new Set();

  constructor(
    private readonly sessionId: SessionId,
    private readonly repository: SessionRepository,
  ) {}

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
    this.staged = [...this.staged, ...items.filter((item) => !this.isTransient(item))];
    return Promise.resolve();
  }

  async popItem(): Promise<AgentInputItem | undefined> {
    const lastStaged = this.staged.at(-1);
    if (lastStaged !== undefined) {
      this.staged = this.staged.slice(0, -1);
      return lastStaged;
    }
    const lastPersisted = (await this.visiblePersisted()).at(-1);
    if (lastPersisted !== undefined) {
      this.removedPersisted += 1;
    }
    return lastPersisted;
  }

  clearSession(): Promise<void> {
    this.staged = [];
    this.cleared = true;
    return Promise.resolve();
  }

  async commit(executor: Executor): Promise<void> {
    if (this.cleared) {
      await this.repository.clear(executor, this.sessionId);
    } else {
      await this.repository.removeLast(executor, this.sessionId, this.removedPersisted);
    }
    await this.repository.append(executor, this.sessionId, this.staged);
    this.persisted = [...(await this.visiblePersisted()), ...this.staged];
    this.staged = [];
    this.removedPersisted = 0;
    this.cleared = false;
  }

  private isTransient(item: AgentInputItem): boolean {
    return 'role' in item && item.role === 'user' && typeof item.content === 'string' && this.transientTexts.has(item.content);
  }

  private async visiblePersisted(): Promise<ReadonlyArray<AgentInputItem>> {
    if (this.cleared) {
      return [];
    }
    this.persisted ??= await this.repository.loadItems(this.sessionId);
    return this.persisted.slice(0, this.persisted.length - this.removedPersisted);
  }
}
