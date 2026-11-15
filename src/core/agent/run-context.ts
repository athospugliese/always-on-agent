import type { ReplyTarget } from '../inbox/inbox.types';
import { mergeStaged, type MemoryWrite } from '../memory/memory.core';
import type { OutboxDraft } from '../outbox/outbox.core';

export interface MemoryStore {
  load(userId: string, paths: ReadonlyArray<string>): Promise<ReadonlyMap<string, string>>;
  listPaths(userId: string): Promise<ReadonlyArray<string>>;
}

export class AgentRunContext {
  private readonly drafts: OutboxDraft[] = [];
  private readonly memoryWrites: MemoryWrite[] = [];

  constructor(
    readonly userId: string,
    readonly runId: string,
    readonly replyTo: ReplyTarget | null,
    private readonly memory: MemoryStore,
  ) {}

  queue(draft: OutboxDraft): void {
    this.drafts.push(draft);
  }

  queuedDrafts(): ReadonlyArray<OutboxDraft> {
    return [...this.drafts];
  }

  stageMemory(write: MemoryWrite): void {
    this.memoryWrites.push(write);
  }

  stagedMemory(): ReadonlyArray<MemoryWrite> {
    return [...this.memoryWrites];
  }

  async readMemory(path: string): Promise<string | null> {
    const files = mergeStaged(await this.memory.load(this.userId, [path]), this.memoryWrites);
    return files.get(path) ?? null;
  }

  async listMemory(): Promise<ReadonlyArray<string>> {
    const persisted = await this.memory.listPaths(this.userId);
    return [...new Set([...persisted, ...this.memoryWrites.map((write) => write.path)])].sort();
  }
}
