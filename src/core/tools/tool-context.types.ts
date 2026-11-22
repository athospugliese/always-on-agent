import type { AgentVersion } from '../agents/agents.core';
import type { EventScope, ReplyTarget } from '../inbox/inbox.types';
import type { MemoryScope, MemoryWrite } from '../memory/memory.core';
import type { OutboxDraft } from '../outbox/outbox.types';
import type { MemoryAccess } from '../routines/routine.core';
import type { MemoryAccessError } from '../routines/routines.errors';
import type { Timer, TimerOp } from '../scheduler/scheduler.core';
import type { RunId } from '../shared/ids';
import type { Result } from '../shared/result';
import type { MemoryHit } from '../memory/search.core';
import type { SessionHit, SessionReadItem } from '../session/session-read.core';

export type MemorySearchResult = Readonly<{ memory: ReadonlyArray<MemoryHit>; session: ReadonlyArray<SessionHit> }>;

export type RunScope = Readonly<{
  event: EventScope;
  runId: RunId;
  now: Date;
  timezone: string;
  replyTo: ReplyTarget | null;
  memoryAccess: MemoryAccess;
  toolConfig: AgentVersion['toolConfig'];
  toolOutputBytes: number;
  dreaming: boolean;
  personSpoke: boolean;
}>;

export interface ToolRunContext {
  readonly scope: RunScope;
  newId(): string;
  queue(draft: OutboxDraft): void;
  readMemory(path: string): Promise<string | null>;
  searchMemory(query: string): Promise<MemorySearchResult>;
  sessionRange(fromSeq: number, toSeq: number, sessionId?: string | null): Promise<ReadonlyArray<SessionReadItem>>;
  toolOutput(callId: string): Promise<string | null>;
  checkWrite(): Result<MemoryScope, MemoryAccessError>;
  stageMemory(write: MemoryWrite): void;
  stageMemoryAfterDelivery(write: MemoryWrite): void;
  stageTimer(op: TimerOp): void;
  activeTimers(): Promise<ReadonlyArray<Timer>>;
  toolConfigOf(toolName: string): unknown;
  noteOutputCut(callId: string): void;
}

export type ToolContext<Config = undefined> = Readonly<{ run: ToolRunContext; config: Config }>;
