import { describe, expect, it } from 'vitest';
import { describeApprovalRequest } from '../../core/approval/approval.core';
import { toolFailure } from '../../core/guards/tool-failure.core';
import { PROFILE_OUTSIDE_PERSON } from '../../core/memory/profile.core';
import type { MemoryAccess } from '../../core/routines/routine.core';
import { fakeToolRunContext, FAKE_RUN_SCOPE, runTool } from '../../testing/run-tool';
import { memoryListTool, memoryReadTool, memoryWriteTool } from './memory.tools';

describe('memory_read', () => {
  it('is a read tool that returns the file, including what the run already staged', async () => {
    const context = fakeToolRunContext({ memory: { 'notes/crypto.md': 'menos crypto' } });
    expect(memoryReadTool).toMatchObject({ toolClass: 'read', keptInReadOnly: false });
    expect(await runTool(memoryReadTool, { path: 'notes/crypto.md' }, context)).toBe('menos crypto');
    context.stageMemory({ path: 'notes/crypto.md', content: 'nada de crypto' });
    expect(await runTool(memoryReadTool, { path: 'notes/crypto.md' }, context)).toBe('nada de crypto');
  });

  it('fails on a missing file and on an invalid path', async () => {
    const context = fakeToolRunContext();
    expect(await runTool(memoryReadTool, { path: 'notes/nada.md' }, context)).toBe(toolFailure('notes/nada.md não existe.'));
    expect(await runTool(memoryReadTool, { path: '../segredo.md' }, context)).toBe(
      toolFailure('Path inválido: ../segredo.md. Use minúsculas, sem "..", terminando em .md.'),
    );
  });
});

describe('memory_list', () => {
  it('lists the files, or says the memory is empty', async () => {
    const context = fakeToolRunContext({ memory: { 'notes/b.md': 'b', 'instructions.md': 'i' } });
    expect(memoryListTool.toolClass).toBe('read');
    expect(await runTool(memoryListTool, {}, context)).toBe('instructions.md\nnotes/b.md');
    expect(await runTool(memoryListTool, {}, fakeToolRunContext())).toBe('Memória vazia.');
  });
});

describe('memory_write', () => {
  it('stages the write for the end of the run', async () => {
    const context = fakeToolRunContext();
    expect(memoryWriteTool.toolClass).toBe('stage');
    expect(await runTool(memoryWriteTool, { path: 'notes/a.md', content: 'a' }, context)).toBe('notes/a.md gravado.');
    expect(context.stagedMemory()).toEqual([{ path: 'notes/a.md', content: 'a' }]);
    expect(context.stagedAfterDelivery()).toEqual([]);
  });

  it('holds a delivery-dependent write until the messages of the run are sent', async () => {
    const context = fakeToolRunContext();
    expect(await runTool(memoryWriteTool, { path: 'notes/a.md', content: 'a', after_delivery: true }, context)).toBe(
      'notes/a.md gravado quando as mensagens desta run forem entregues.',
    );
    expect(context.stagedMemory()).toEqual([]);
    expect(context.stagedAfterDelivery()).toEqual([{ path: 'notes/a.md', content: 'a' }]);
  });

  it('refuses a scope without write access, a profile outside a person and a path it may not write', async () => {
    const readOnly: MemoryAccess = { org: 'read_only', agent: 'read_only', person: 'read_only' };
    const denied = fakeToolRunContext({ scope: { memoryAccess: readOnly } });
    const withoutPerson = fakeToolRunContext({ scope: { event: { ...FAKE_RUN_SCOPE.event, personId: null } } });
    expect(await runTool(memoryWriteTool, { path: 'notes/a.md', content: 'a' }, denied)).toBe(
      toolFailure('A rotina desta run não permite gravar na memória do escopo person (acesso read_only).'),
    );
    expect(await runTool(memoryWriteTool, { path: 'profile.md', content: '---\ntimezone: UTC\n---\n' }, withoutPerson)).toBe(
      toolFailure(PROFILE_OUTSIDE_PERSON),
    );
    expect(await runTool(memoryWriteTool, { path: 'sent/recent.md', content: 'a' }, fakeToolRunContext())).toBe(
      toolFailure('Sem permissão de escrita em sent/recent.md. Só instructions.md, profile.md e notes/<nome>.md podem ser gravados.'),
    );
    expect(denied.stagedMemory()).toEqual([]);
    expect(withoutPerson.stagedMemory()).toEqual([]);
  });

  it('asks approval only to change instructions.md', () => {
    expect(memoryWriteTool.needsApproval({ path: 'instructions.md', content: 'x', after_delivery: null })).toBe(true);
    expect(memoryWriteTool.needsApproval({ path: 'notes/a.md', content: 'x', after_delivery: null })).toBe(false);
  });

  it('describes the approval request with the same text as before', () => {
    const args = { path: 'instructions.md', content: 'responda em inglês\nsempre', after_delivery: null };
    expect(memoryWriteTool.describeApproval(args)).toBe('Alterar **instructions.md** para:\n> responda em inglês\n> sempre');
    expect(memoryWriteTool.describeApproval(args)).toBe(
      describeApprovalRequest({ callId: 'call-1', toolName: 'memory_write', arguments: args }),
    );
  });
});
