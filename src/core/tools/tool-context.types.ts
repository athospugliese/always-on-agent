import type { AgentVersion } from '../agents/agents.core';
import type { EventScope, ReplyTarget } from '../inbox/inbox.types';
import type { MemoryScope, MemoryWrite } from '../memory/memory.core';
import type { OutboxDraft } from '../outbox/outbox.types';
import type { MemoryAccess } from '../routines/routine.core';
import type { MemoryAccessError } from '../routines/routines.errors';
import type { Timer, TimerOp } from '../scheduler/scheduler.core';
import type { RunId } from '../shared/ids';
import type { Result } from '../shared/result';

export type RunScope = Readonly<{
  event: EventScope;
  runId: RunId;
  now: Date;
  timezone: string;
  replyTo: ReplyTarget | null;
  memoryAccess: MemoryAccess;
  toolConfig: AgentVersion['toolConfig'];
}>;

export interface ToolRunContext {
  readonly scope: RunScope;
  newId(): string;
  queue(draft: OutboxDraft): void;
  readMemory(path: string): Promise<string | null>;
  listMemory(): Promise<ReadonlyArray<string>>;
  checkWrite(): Result<MemoryScope, MemoryAccessError>;
  stageMemory(write: MemoryWrite): void;
  stageMemoryAfterDelivery(write: MemoryWrite): void;
  stageTimer(op: TimerOp): void;
  activeTimers(): Promise<ReadonlyArray<Timer>>;
  toolConfigOf(toolName: string): unknown;
  noteOutputCut(callId: string): void;
}

export type ToolContext<Config = undefined> = Readonly<{ run: ToolRunContext; config: Config }>;
