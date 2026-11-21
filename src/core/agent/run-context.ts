import { inboxKeyOf } from '../inbox/inbox.core';
import type { EventScope, InboxKey, ReplyTarget } from '../inbox/inbox.types';
import {
  mergeStaged,
  readScopesFor,
  writeScopeFor,
  type MemoryScope,
  type MemoryWrite,
} from '../memory/memory.core';
import type { OutboxDraft } from '../outbox/outbox.types';
import { checkWriteAccess, readableScopes } from '../routines/routine.core';
import type { MemoryAccessError } from '../routines/routines.errors';
import { applyTimerOps, type Timer, type TimerOp } from '../scheduler/scheduler.core';
import type { Result } from '../shared/result';
import type { RunScope, ToolRunContext } from '../tools/tool-context.types';

export interface MemoryStore {
  load(scope: MemoryScope, paths: ReadonlyArray<string>): Promise<ReadonlyMap<string, string>>;
  listPaths(scope: MemoryScope): Promise<ReadonlyArray<string>>;
}

export interface TimerStore {
  listActive(key: InboxKey): Promise<ReadonlyArray<Timer>>;
}

export type RunStores = Readonly<{ memory: MemoryStore; timers: TimerStore; newId: () => string }>;

export class AgentRunContext implements ToolRunContext {
  private readonly drafts: OutboxDraft[] = [];
  private readonly memoryWrites: MemoryWrite[] = [];
  private readonly deliveryWrites: MemoryWrite[] = [];
  private readonly timerOps: TimerOp[] = [];
  private readonly outputCuts: string[] = [];

  constructor(
    readonly scope: RunScope,
    private readonly stores: RunStores,
  ) {}

  toJSON(): Readonly<{ agentId: string; conversationId: string; runId: string }> {
    return {
      agentId: this.scope.event.agentId,
      conversationId: this.scope.event.conversationId,
      runId: this.scope.runId,
    };
  }

  get eventScope(): EventScope {
    return this.scope.event;
  }

  get inboxKey(): InboxKey {
    return inboxKeyOf(this.scope.event);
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

  stageMemoryAfterDelivery(write: MemoryWrite): void {
    this.deliveryWrites.push(write);
  }

  stagedAfterDelivery(): ReadonlyArray<MemoryWrite> {
    return [...this.deliveryWrites];
  }

  async readMemory(path: string): Promise<string | null> {
    const persisted = new Map<string, string>();
    for (const scope of this.readableScopes()) {
      for (const [key, value] of await this.stores.memory.load(scope, [path])) {
        persisted.set(key, value);
      }
    }
    return mergeStaged(persisted, this.memoryWrites).get(path) ?? null;
  }

  async listMemory(): Promise<ReadonlyArray<string>> {
    const persisted: string[] = [];
    for (const scope of this.readableScopes()) {
      persisted.push(...(await this.stores.memory.listPaths(scope)));
    }
    return [...new Set([...persisted, ...this.memoryWrites.map((write) => write.path)])].sort();
  }

  writeScope(): MemoryScope {
    return writeScopeFor(this.scope.event);
  }

  checkWrite(): Result<MemoryScope, MemoryAccessError> {
    return checkWriteAccess(this.writeScope(), this.scope.memoryAccess);
  }

  private readableScopes(): ReadonlyArray<MemoryScope> {
    return readableScopes(readScopesFor(this.scope.event), this.scope.memoryAccess);
  }

  stageTimer(op: TimerOp): void {
    this.timerOps.push(op);
  }

  stagedTimers(): ReadonlyArray<TimerOp> {
    return [...this.timerOps];
  }

  async activeTimers(): Promise<ReadonlyArray<Timer>> {
    return applyTimerOps(await this.stores.timers.listActive(this.inboxKey), this.timerOps);
  }

  toolConfigOf(toolName: string): unknown {
    return Object.hasOwn(this.scope.toolConfig, toolName) ? this.scope.toolConfig[toolName] : undefined;
  }

  noteOutputCut(callId: string): void {
    this.outputCuts.push(callId);
  }

  cutOutputs(): ReadonlyArray<string> {
    return [...this.outputCuts];
  }
}

export type SerializableRunContext = {
  agentId: string;
  conversationId: string;
  runId: string;
  runtime: AgentRunContext;
};

export const toRunContext = (runtime: AgentRunContext): SerializableRunContext => ({
  agentId: runtime.scope.event.agentId,
  conversationId: runtime.scope.event.conversationId,
  runId: runtime.scope.runId,
  runtime,
});

export const runtimeOf = (runContext: { context: unknown } | undefined): AgentRunContext | undefined => {
  const value = runContext?.context;
  if (typeof value === 'object' && value !== null && 'runtime' in value && value.runtime instanceof AgentRunContext) {
    return value.runtime;
  }
  return undefined;
};
