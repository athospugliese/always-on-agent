import type { ReplyTarget } from '../inbox/inbox.types';
import { mergeStaged, type MemoryWrite } from '../memory/memory.core';
import type { OutboxDraft } from '../outbox/outbox.core';
import { applyTimerOps, type Timer, type TimerOp } from '../scheduler/scheduler.core';

export interface MemoryStore {
  load(userId: string, paths: ReadonlyArray<string>): Promise<ReadonlyMap<string, string>>;
  listPaths(userId: string): Promise<ReadonlyArray<string>>;
}

export interface TimerStore {
  listActive(userId: string): Promise<ReadonlyArray<Timer>>;
}

export type RunScope = Readonly<{
  userId: string;
  runId: string;
  now: Date;
  timezone: string;
  replyTo: ReplyTarget | null;
}>;

export type RunStores = Readonly<{ memory: MemoryStore; timers: TimerStore; newId: () => string }>;

export class AgentRunContext {
  private readonly drafts: OutboxDraft[] = [];
  private readonly memoryWrites: MemoryWrite[] = [];
  private readonly timerOps: TimerOp[] = [];

  constructor(
    readonly scope: RunScope,
    private readonly stores: RunStores,
  ) {}

  toJSON(): Readonly<{ userId: string; runId: string }> {
    return { userId: this.scope.userId, runId: this.scope.runId };
  }

  get userId(): string {
    return this.scope.userId;
  }

  get replyTo(): ReplyTarget | null {
    return this.scope.replyTo;
  }

  newId(): string {
    return this.stores.newId();
  }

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
    const files = mergeStaged(await this.stores.memory.load(this.userId, [path]), this.memoryWrites);
    return files.get(path) ?? null;
  }

  async listMemory(): Promise<ReadonlyArray<string>> {
    const persisted = await this.stores.memory.listPaths(this.userId);
    return [...new Set([...persisted, ...this.memoryWrites.map((write) => write.path)])].sort();
  }

  stageTimer(op: TimerOp): void {
    this.timerOps.push(op);
  }

  stagedTimers(): ReadonlyArray<TimerOp> {
    return [...this.timerOps];
  }

  async activeTimers(): Promise<ReadonlyArray<Timer>> {
    return applyTimerOps(await this.stores.timers.listActive(this.userId), this.timerOps);
  }
}

export type SerializableRunContext = {
  userId: string;
  runId: string;
  runtime: AgentRunContext;
};

export const toRunContext = (runtime: AgentRunContext): SerializableRunContext => ({
  userId: runtime.scope.userId,
  runId: runtime.scope.runId,
  runtime,
});

export const runtimeOf = (runContext: { context: unknown } | undefined): AgentRunContext | undefined => {
  const value = runContext?.context;
  if (value instanceof AgentRunContext) {
    return value;
  }
  if (typeof value === 'object' && value !== null && 'runtime' in value && value.runtime instanceof AgentRunContext) {
    return value.runtime;
  }
  return undefined;
};
