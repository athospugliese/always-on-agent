import type { AgentInputItem, Session } from '@openai/agents';
import type { Executor } from '../db/db.module';
import type { SessionRepository } from './session.repository';

export class PostgresSession implements Session {
  private persisted: ReadonlyArray<AgentInputItem> | null = null;
  private staged: ReadonlyArray<AgentInputItem> = [];

  constructor(
    private readonly sessionId: string,
    private readonly repository: SessionRepository,
  ) {}

  getSessionId(): Promise<string> {
    return Promise.resolve(this.sessionId);
  }

  async getItems(limit?: number): Promise<AgentInputItem[]> {
    this.persisted ??= await this.repository.loadItems(this.sessionId);
    const all = [...this.persisted, ...this.staged];
    return limit === undefined ? all : all.slice(-limit);
  }

  addItems(items: AgentInputItem[]): Promise<void> {
    this.staged = [...this.staged, ...items];
    return Promise.resolve();
  }

  async popItem(): Promise<AgentInputItem | undefined> {
    const last = this.staged.at(-1);
    if (last !== undefined) {
      this.staged = this.staged.slice(0, -1);
      return last;
    }
    this.persisted = null;
    return this.repository.popLast(this.sessionId);
  }

  async clearSession(): Promise<void> {
    this.staged = [];
    this.persisted = [];
    await this.repository.clear(this.sessionId);
  }

  async commit(executor: Executor): Promise<void> {
    await this.repository.append(executor, this.sessionId, this.staged);
    this.persisted = [...(this.persisted ?? []), ...this.staged];
    this.staged = [];
  }
}
