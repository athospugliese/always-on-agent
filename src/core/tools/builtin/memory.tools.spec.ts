import { describe, expect, it } from 'vitest';
import { fakeToolRunContext, FAKE_RUN_SCOPE, runTool } from '../../../testing/run-tool';
import { toolFailure } from '../../guards/tool-failure.core';
import { PROFILE_OUTSIDE_PERSON } from '../../memory/profile.core';
import type { MemoryAccess } from '../../routines/routine.core';
import { memoryReadTool, memorySearchTool, memoryWriteTool } from './memory.tools';
import { sessionReadTool } from './session.tools';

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

describe('memory_search', () => {
  it('is a read tool that returns metadata of the matching files and session items, not the whole content', async () => {
    const context = fakeToolRunContext({
      memory: { 'notes/crypto.md': '# Crypto\nmenos crypto no digest', 'notes/outro.md': 'nada a ver' },
      session: [{ role: 'user', content: 'prefiro menos crypto' }],
    });
    expect(memorySearchTool).toMatchObject({ toolClass: 'read', keptInReadOnly: false });
    const output = await runTool(memorySearchTool, { query: 'crypto' }, context);
    expect(output).toContain('notes/crypto.md');
    expect(output).toContain('bytes');
    expect(output).toContain('sessão · item 1');
    expect(output).not.toContain('notes/outro.md');
  });

  it('lists every file with an empty query, or says the memory is empty', async () => {
    const context = fakeToolRunContext({ memory: { 'notes/b.md': 'b', 'instructions.md': 'i' } });
    const output = await runTool(memorySearchTool, { query: '  ' }, context);
    expect(output).toContain('instructions.md');
    expect(output).toContain('notes/b.md');
    expect(await runTool(memorySearchTool, { query: '' }, fakeToolRunContext())).toBe('Memória vazia.');
  });
});

describe('session_read', () => {
  const session = [
    { role: 'user', content: 'primeira' },
    { type: 'function_call', callId: 'c1', name: 'memory_read', arguments: '{}' },
    { type: 'function_call_result', callId: 'c1', output: 'abcdefghij' },
  ];

  it('is a read tool that rereads items by position', async () => {
    expect(sessionReadTool).toMatchObject({ toolClass: 'read' });
    const output = await runTool(sessionReadTool, { from_seq: 1, to_seq: 2 }, fakeToolRunContext({ session }));
    expect(output).toBe('[1] user: primeira\n[2] tool memory_read (call_id c1): {}');
  });

  it('reads the rest of a result by call id and offset', async () => {
    const output = await runTool(sessionReadTool, { call_id: 'c1', offset: 4 }, fakeToolRunContext({ session }));
    expect(output).toContain('efghij');
    expect(output).toContain('Fim do resultado de c1 (10 bytes)');
  });

  it('prefers a result of the run in progress, which is not stored yet', async () => {
    const context = fakeToolRunContext();
    context.trackLiveItems([{ type: 'function_call_result', callId: 'c9', output: { type: 'text', text: 'ao vivo' } }]);
    expect(await runTool(sessionReadTool, { call_id: 'c9' }, context)).toContain('ao vivo');
  });

  it('asks for a position or a call id', async () => {
    expect(await runTool(sessionReadTool, {}, fakeToolRunContext())).toContain('Informe from_seq');
  });
});

const NOTE = 'Prefere respostas curtas.\nEvidência: itens 3, 4.\nStatus: confirmado';

describe('memory_write', () => {
  it('writes only wiki pages and notes during a dreaming pass', async () => {
    const dreaming = fakeToolRunContext({ scope: { dreaming: true, event: { ...FAKE_RUN_SCOPE.event, personId: null } } });
    expect(await runTool(memoryWriteTool, { path: 'wiki/deploy.md', content: '# Deploy' }, dreaming)).toBe('wiki/deploy.md gravado.');
    expect(await runTool(memoryWriteTool, { path: 'notes/index.md', content: 'x' }, dreaming)).toContain('nunca notes/index.md');
    expect(await runTool(memoryWriteTool, { path: 'wiki/deploy.md', content: 'x' }, fakeToolRunContext())).toContain(
      'Sem permissão de escrita em wiki/deploy.md',
    );
  });

  it('refuses a note about the person without evidence and status, but not a note of the agent about its own work', async () => {
    const person = fakeToolRunContext();
    expect(await runTool(memoryWriteTool, { path: 'notes/p.md', content: 'Prefere curto.' }, person)).toContain(
      'Nota sobre a pessoa sem evidência em notes/p.md',
    );
    expect(await runTool(memoryWriteTool, { path: 'notes/p.md', content: 'Prefere curto.\nEvidência: item 2' }, person)).toContain(
      'sem evidência',
    );
    expect(await runTool(memoryWriteTool, { path: 'notes/index.md', content: '- notes/p.md: preferências' }, person)).toBe(
      'notes/index.md gravado.',
    );
    const agentOnly = fakeToolRunContext({ scope: { event: { ...FAKE_RUN_SCOPE.event, personId: null } } });
    expect(await runTool(memoryWriteTool, { path: 'notes/trabalho.md', content: 'O deploy roda às 18h.' }, agentOnly)).toBe(
      'notes/trabalho.md gravado.',
    );
  });

  it('stages the write for the end of the run', async () => {
    const context = fakeToolRunContext();
    expect(memoryWriteTool.toolClass).toBe('stage');
    expect(await runTool(memoryWriteTool, { path: 'notes/a.md', content: NOTE }, context)).toBe('notes/a.md gravado.');
    expect(context.stagedMemory()).toEqual([{ path: 'notes/a.md', content: NOTE }]);
    expect(context.stagedAfterDelivery()).toEqual([]);
  });

  it('holds a delivery-dependent write until the messages of the run are sent', async () => {
    const context = fakeToolRunContext();
    expect(await runTool(memoryWriteTool, { path: 'notes/a.md', content: NOTE, after_delivery: true }, context)).toBe(
      'notes/a.md gravado quando as mensagens desta run forem entregues.',
    );
    expect(context.stagedMemory()).toEqual([]);
    expect(context.stagedAfterDelivery()).toEqual([{ path: 'notes/a.md', content: NOTE }]);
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
      toolFailure('Sem permissão de escrita em sent/recent.md. Só instructions.md, profile.md, notes/<nome>.md e tasks/<nome>.md podem ser gravados.'),
    );
    expect(denied.stagedMemory()).toEqual([]);
    expect(withoutPerson.stagedMemory()).toEqual([]);
  });

  it('asks approval to change instructions.md unless the person asked for it in the batch', () => {
    const instructions = { path: 'instructions.md', content: 'x', after_delivery: null };
    const agentScope = { ...FAKE_RUN_SCOPE, event: { ...FAKE_RUN_SCOPE.event, personId: null } };
    expect(memoryWriteTool.needsApproval(instructions, FAKE_RUN_SCOPE)).toBe(false);
    expect(memoryWriteTool.needsApproval(instructions, agentScope)).toBe(true);
    expect(memoryWriteTool.needsApproval(instructions)).toBe(true);
    expect(memoryWriteTool.needsApproval(instructions, { ...FAKE_RUN_SCOPE, personSpoke: false })).toBe(true);
    expect(memoryWriteTool.needsApproval({ path: 'notes/a.md', content: 'x', after_delivery: null }, agentScope)).toBe(false);
  });

  it('describes the approval request with the path and the quoted content', () => {
    const args = { path: 'instructions.md', content: 'responda em inglês\nsempre', after_delivery: null };
    expect(memoryWriteTool.describeApproval(args)).toBe('Alterar **instructions.md** para:\n> responda em inglês\n> sempre');
  });
});
