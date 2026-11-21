import { inboxKeyOf } from '../inbox/inbox.core';
import type { EventScope, InboxKey, ReplyTarget } from '../inbox/inbox.types';
import {
  mergeStaged,
  readScopesFor,
  versionedWrites,
  writeScopeFor,
  type MemoryScope,
  type MemoryVersion,
  type MemoryWrite,
  type VersionedFile,
  type VersionedWrite,
} from '../memory/memory.core';
import type { OutboxDraft } from '../outbox/outbox.types';
import { checkWriteAccess, readableScopes } from '../routines/routine.core';
import type { MemoryAccessError } from '../routines/routines.errors';
import { applyTimerOps, type Timer, type TimerOp } from '../scheduler/scheduler.core';
import type { Result } from '../shared/result';
import type { MemorySearchResult, RunScope, ToolRunContext } from '../tools/tool-context.types';
import { normalizeQuery, SEARCH_MAX_HITS, type MemoryHit } from '../memory/search.core';
import { outputTextOf, type SessionHit, type SessionReadItem } from '../session/session-read.core';
import { z } from 'zod';

const resultOutputSchema = z.object({ type: z.literal('function_call_result'), callId: z.string(), output: z.unknown() });

export interface MemoryStore {
  loadVersioned(scope: MemoryScope, paths: ReadonlyArray<string>): Promise<ReadonlyMap<string, VersionedFile>>;
  search(scopes: ReadonlyArray<MemoryScope>, query: string, limit: number): Promise<ReadonlyArray<MemoryHit>>;
}

export interface SessionStore {
  range(fromSeq: number, toSeq: number, sessionId: string | null): Promise<ReadonlyArray<SessionReadItem>>;
  resultOf(callId: string): Promise<unknown>;
  search(query: string, limit: number): Promise<ReadonlyArray<SessionHit>>;
}

export interface TimerStore {
  listActive(key: InboxKey): Promise<ReadonlyArray<Timer>>;
}

export type RunStores = Readonly<{ memory: MemoryStore; timers: TimerStore; session: SessionStore; newId: () => string }>;

export class AgentRunContext implements ToolRunContext {
  private readonly drafts: OutboxDraft[] = [];
  private readonly memoryWrites: MemoryWrite[] = [];
  private readonly deliveryWrites: MemoryWrite[] = [];
  private readonly timerOps: TimerOp[] = [];
  private readonly outputCuts: string[] = [];
  private readonly readVersions = new Map<string, MemoryVersion | null>();
  private readonly liveResults = new Map<string, string>();
  private readsSince: Date;

  constructor(
    readonly scope: RunScope,
    private readonly stores: RunStores,
  ) {
    this.readsSince = scope.now;
  }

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
    const writeKind = this.writeScope().kind;
    for (const scope of this.readableScopes()) {
      const files = await this.stores.memory.loadVersioned(scope, [path]);
      for (const [key, file] of files) {
        persisted.set(key, file.content);
      }
      if (scope.kind === writeKind && !this.readVersions.has(path)) {
        this.readVersions.set(path, files.get(path)?.version ?? null);
      }
    }
    return mergeStaged(persisted, this.memoryWrites).get(path) ?? null;
  }

  async searchMemory(query: string): Promise<MemorySearchResult> {
    const normalized = normalizeQuery(query);
    const [memoryHits, sessionHits] = await Promise.all([
      this.stores.memory.search(this.readableScopes(), normalized, SEARCH_MAX_HITS),
      this.stores.session.search(normalized, SEARCH_MAX_HITS),
    ]);
    return { memory: memoryHits, session: sessionHits };
  }

  sessionRange(fromSeq: number, toSeq: number, sessionId: string | null = null): Promise<ReadonlyArray<SessionReadItem>> {
    return this.stores.session.range(fromSeq, toSeq, sessionId);
  }

  async toolOutput(callId: string): Promise<string | null> {
    const staged = this.liveResults.get(callId);
    if (staged !== undefined) {
      return staged;
    }
    const stored = resultOutputSchema.safeParse(await this.stores.session.resultOf(callId));
    return stored.success ? outputTextOf(stored.data.output) : null;
  }

  trackLiveItems(items: ReadonlyArray<unknown>): void {
    for (const item of items) {
      const result = resultOutputSchema.safeParse(item);
      if (result.success) {
        this.liveResults.set(result.data.callId, outputTextOf(result.data.output));
      }
    }
  }

  versioned(writes: ReadonlyArray<MemoryWrite>): ReadonlyArray<VersionedWrite> {
    return versionedWrites(writes, this.readVersions, this.readsSince);
  }

  versionedAfter(writes: ReadonlyArray<MemoryWrite>, writtenNow: ReadonlyArray<MemoryWrite>, commitAt: Date): ReadonlyArray<VersionedWrite> {
    const rewritten = new Set(writtenNow.map((write) => write.path));
    return this.versioned(writes).map((write) =>
      rewritten.has(write.path) ? { ...write, expected: { kind: 'notAfter', at: commitAt } } : write,
    );
  }

  resumeReadsFrom(checkpointAt: Date): void {
    if (checkpointAt < this.readsSince) {
      this.readsSince = checkpointAt;
    }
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
