import { z } from 'zod';
import { AgentRunContext, type MemoryStore, type SessionStore, type TimerStore } from '../core/agent/run-context';
import { writeScopeFor, type VersionedFile } from '../core/memory/memory.core';
import { FULL_MEMORY_ACCESS } from '../core/routines/routine.core';
import type { Timer } from '../core/scheduler/scheduler.core';
import { agentIdOf, conversationIdOf, orgIdOf, personIdOf, runIdOf } from '../core/shared/ids';
import type { RunScope, ToolRunContext } from '../core/tools/tool-context.types';
import type { ToolDefinition } from '../core/tools/tool.types';

export type FakeRunState = Readonly<{
  scope: Partial<RunScope>;
  memory: Readonly<Record<string, string>>;
  timers: ReadonlyArray<Timer>;
  session: ReadonlyArray<unknown>;
}>;

export type FakeToolRunContext = AgentRunContext;

export const FAKE_MEMORY_VERSION = '2026-01-05 12:00:00.000001+00';

export const FAKE_RUN_SCOPE: RunScope = {
  event: {
    orgId: orgIdOf('00000000-0000-4000-8000-000000000001'),
    agentId: agentIdOf('00000000-0000-4000-8000-000000000002'),
    conversationId: conversationIdOf('00000000-0000-4000-8000-000000000003'),
    personId: personIdOf('00000000-0000-4000-8000-000000000004'),
  },
  runId: runIdOf('00000000-0000-4000-8000-000000000005'),
  now: new Date('2026-01-05T12:00:00.000Z'),
  timezone: 'America/Sao_Paulo',
  replyTo: { channel: 'discord', address: 'canal-de-teste' },
  memoryAccess: FULL_MEMORY_ACCESS,
  toolConfig: {},
  toolOutputBytes: 40 * 1024,
  dreaming: false,
  personSpoke: true,
};

const memoryStoreOf = (scope: RunScope, files: FakeRunState['memory']): MemoryStore => {
  const holds = (kind: string): boolean => kind === writeScopeFor(scope.event).kind;
  return {
    loadVersioned: (memoryScope, paths) =>
      Promise.resolve(
        new Map(
          holds(memoryScope.kind)
            ? paths.flatMap((path): ReadonlyArray<readonly [string, VersionedFile]> => {
                const content = Object.hasOwn(files, path) ? files[path] : undefined;
                return content === undefined ? [] : [[path, { content, version: FAKE_MEMORY_VERSION }]];
              })
            : [],
        ),
      ),
    search: (scopes, query) =>
      Promise.resolve(
        scopes.some((memoryScope) => holds(memoryScope.kind))
          ? Object.entries(files)
              .filter(([path, content]) => query === '' || `${path} ${content}`.includes(query))
              .map(([path, content]) => ({
                scope: writeScopeFor(scope.event).kind,
                path,
                title: null,
                updatedAt: scope.now,
                bytes: content.length,
                snippet: query === '' ? '' : content.slice(0, 80),
              }))
          : [],
      ),
  };
};

const resultSchema = z.object({ type: z.literal('function_call_result'), callId: z.string() });

const sessionStoreOf = (items: FakeRunState['session']): SessionStore => ({
  range: (fromSeq, toSeq, sessionId) =>
    Promise.resolve(
      items.flatMap((item, index) =>
        sessionId === null && index + 1 >= fromSeq && index + 1 <= toSeq ? [{ seq: index + 1, kind: 'item' as const, item }] : [],
      ),
    ),
  resultOf: (callId) =>
    Promise.resolve(
      items.find((item) => {
        const result = resultSchema.safeParse(item);
        return result.success && result.data.callId === callId;
      }) ?? null,
    ),
  search: (query) =>
    Promise.resolve(
      items.flatMap((item, index) =>
        query !== '' && JSON.stringify(item).includes(query)
          ? [{ seq: index + 1, createdAt: FAKE_RUN_SCOPE.now, snippet: JSON.stringify(item).slice(0, 80) }]
          : [],
      ),
    ),
});

const timerStoreOf = (timers: ReadonlyArray<Timer>): TimerStore => ({
  listActive: () => Promise.resolve(timers),
});

const countingIds = (): (() => string) => {
  const issued: string[] = [];
  return () => {
    const id = `id-${String(issued.length + 1)}`;
    issued.push(id);
    return id;
  };
};

export const fakeToolRunContext = (overrides: Partial<FakeRunState> = {}): FakeToolRunContext => {
  const scope: RunScope = { ...FAKE_RUN_SCOPE, ...overrides.scope };
  return new AgentRunContext(scope, {
    memory: memoryStoreOf(scope, overrides.memory ?? {}),
    timers: timerStoreOf(overrides.timers ?? []),
    session: sessionStoreOf(overrides.session ?? []),
    newId: countingIds(),
  });
};

export const runTool = (definition: ToolDefinition, input: unknown, context: ToolRunContext): Promise<string> =>
  definition.run(input, context);
