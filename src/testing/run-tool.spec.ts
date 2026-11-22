import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { OutboxDraft } from '../core/outbox/outbox.types';
import type { Timer } from '../core/scheduler/scheduler.core';
import { timerIdOf } from '../core/shared/ids';
import { ok } from '../core/shared/result';
import { defineTool } from '../core/tools/define-tool';
import { FAKE_MEMORY_VERSION, FAKE_RUN_SCOPE, fakeToolRunContext, runTool } from './run-tool';

const timer: Timer = {
  id: timerIdOf('timer-1'),
  scope: FAKE_RUN_SCOPE.event,
  kind: 'followup',
  dueAt: new Date('2026-01-05T13:00:00.000Z'),
  rrule: null,
  timezone: null,
  payload: { note: 'beber água', replyTo: FAKE_RUN_SCOPE.replyTo },
  createdAt: FAKE_RUN_SCOPE.now,
  routineId: null,
};

describe('fakeToolRunContext', () => {
  it('starts from a complete scope and takes overrides field by field', () => {
    expect(fakeToolRunContext().scope).toEqual(FAKE_RUN_SCOPE);
    const context = fakeToolRunContext({ scope: { timezone: 'UTC', replyTo: null } });
    expect(context.scope).toEqual({ ...FAKE_RUN_SCOPE, timezone: 'UTC', replyTo: null });
  });

  it('serves the given memory files and shows what a tool staged on top of them', async () => {
    const context = fakeToolRunContext({ memory: { 'notes/a.md': 'a' } });
    expect(await context.readMemory('notes/a.md')).toBe('a');
    expect(await context.readMemory('notes/b.md')).toBeNull();
    context.stageMemory({ path: 'notes/b.md', content: 'b' });
    context.stageMemoryAfterDelivery({ path: 'sent/recent.md', content: 'c' });
    expect((await context.searchMemory('')).memory.map((hit) => hit.path)).toEqual(['notes/a.md']);
    expect(context.stagedMemory()).toEqual([{ path: 'notes/b.md', content: 'b' }]);
    expect(context.stagedAfterDelivery()).toEqual([{ path: 'sent/recent.md', content: 'c' }]);
  });

  it('remembers the version of each file it read in the write scope', async () => {
    const context = fakeToolRunContext({ memory: { 'notes/a.md': 'a' } });
    await context.readMemory('notes/a.md');
    await context.readMemory('notes/novo.md');
    expect(
      context.versioned([
        { path: 'notes/a.md', content: 'a2' },
        { path: 'notes/novo.md', content: 'n' },
        { path: 'notes/outra.md', content: 'o' },
      ]),
    ).toEqual([
      { path: 'notes/a.md', content: 'a2', expected: { kind: 'exact', version: FAKE_MEMORY_VERSION } },
      { path: 'notes/novo.md', content: 'n', expected: { kind: 'absent' } },
      { path: 'notes/outra.md', content: 'o', expected: { kind: 'notAfter', at: FAKE_RUN_SCOPE.now } },
    ]);
  });

  it('expects a delivery write of a path the run also writes now to follow that write, and resumes reads from a checkpoint', async () => {
    const context = fakeToolRunContext({ memory: { 'notes/a.md': 'a' } });
    await context.readMemory('notes/a.md');
    const commitAt = new Date('2026-01-05T12:05:00.000Z');
    expect(context.versionedAfter([{ path: 'notes/a.md', content: 'depois' }], [{ path: 'notes/a.md', content: 'agora' }], commitAt)).toEqual([
      { path: 'notes/a.md', content: 'depois', expected: { kind: 'notAfter', at: commitAt } },
    ]);
    const checkpointAt = new Date('2026-01-05T11:00:00.000Z');
    context.resumeReadsFrom(checkpointAt);
    expect(context.versioned([{ path: 'notes/b.md', content: 'b' }])).toEqual([
      { path: 'notes/b.md', content: 'b', expected: { kind: 'notAfter', at: checkpointAt } },
    ]);
  });

  it('applies the memory access of the scope like a real run', async () => {
    const context = fakeToolRunContext({
      scope: { memoryAccess: { org: 'none', agent: 'none', person: 'none' } },
      memory: { 'notes/a.md': 'a' },
    });
    expect(await context.readMemory('notes/a.md')).toBeNull();
    expect(context.checkWrite()).toMatchObject({ ok: false });
    expect(fakeToolRunContext().checkWrite()).toMatchObject({ ok: true, value: { kind: 'person' } });
  });

  it('serves the given timers and shows the staged timer operations', async () => {
    const context = fakeToolRunContext({ timers: [timer] });
    expect(await context.activeTimers()).toEqual([timer]);
    context.stageTimer({ kind: 'cancel', timerId: timerIdOf('timer-1') });
    expect(await context.activeTimers()).toEqual([]);
    expect(context.stagedTimers()).toEqual([{ kind: 'cancel', timerId: 'timer-1' }]);
  });

  it('issues predictable ids and keeps the queued drafts', () => {
    const context = fakeToolRunContext();
    expect([context.newId(), context.newId()]).toEqual(['id-1', 'id-2']);
    expect(fakeToolRunContext().newId()).toBe('id-1');
    const draft: OutboxDraft = { channel: 'discord', kind: 'message', body: { address: 'canal', text: 'oi' } };
    context.queue(draft);
    expect(context.queuedDrafts()).toEqual([draft]);
  });
});

describe('runTool', () => {
  it('runs a definition against the context without the SDK', async () => {
    const greet = defineTool({
      name: 'greet',
      description: 'Cumprimenta.',
      instructions: 'Use greet para cumprimentar.',
      parameters: z.object({ name: z.string() }),
      toolClass: 'read',
      approval: 'never',
      execute: ({ name }, { run }) => ok(`Olá, ${name}, em ${run.scope.timezone}.`),
    });
    expect(await runTool(greet, { name: 'Ana' }, fakeToolRunContext())).toBe('Olá, Ana, em America/Sao_Paulo.');
  });
});
