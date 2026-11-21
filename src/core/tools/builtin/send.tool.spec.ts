import { describe, expect, it } from 'vitest';
import { fakeToolRunContext, runTool } from '../../../testing/run-tool';
import { toolFailure } from '../../guards/tool-failure.core';
import { MAX_MESSAGE_LENGTH } from '../../outbox/outbox.core';
import { sendTool } from './send.tool';

describe('send', () => {
  it('is an external tool that never asks approval and stays in read-only mode', () => {
    expect(sendTool).toMatchObject({ name: 'send', toolClass: 'external', keptInReadOnly: true });
    expect(sendTool.needsApproval({ text: 'oi' })).toBe(false);
    expect(sendTool.describeApproval({ text: 'oi' })).toBeNull();
    expect(sendTool.instructions).toContain('message.received');
  });

  it('queues the trimmed message to where the run replies', async () => {
    const context = fakeToolRunContext({ scope: { replyTo: { channel: 'discord', address: 'chan-1' } } });
    expect(await runTool(sendTool, { text: '  olá  ' }, context)).toBe('Mensagem na fila da outbox.');
    expect(context.queuedDrafts()).toEqual([{ channel: 'discord', kind: 'message', body: { address: 'chan-1', text: 'olá' } }]);
  });

  it('tells the model why nothing was queued', async () => {
    const context = fakeToolRunContext();
    expect(await runTool(sendTool, { text: '   ' }, context)).toBe(
      toolFailure('A mensagem está vazia. Envie um texto com conteúdo.'),
    );
    expect(await runTool(sendTool, { text: 'x'.repeat(MAX_MESSAGE_LENGTH + 1) }, context)).toBe(
      toolFailure(
        `A mensagem tem ${String(MAX_MESSAGE_LENGTH + 1)} caracteres; o limite é ${String(MAX_MESSAGE_LENGTH)}. Encurte ou divida em mais de um send.`,
      ),
    );
    expect(await runTool(sendTool, { text: 'oi' }, fakeToolRunContext({ scope: { replyTo: null } }))).toBe(
      toolFailure('Não há destino para responder nesta run. Fique em silêncio.'),
    );
    expect(context.queuedDrafts()).toEqual([]);
  });

  it('names the reply target of the run as its destination', () => {
    const context = fakeToolRunContext({ scope: { replyTo: { channel: 'discord', address: 'chan-1' } } });
    expect(sendTool.destinationOf({ text: 'oi' }, context)).toBe('discord:chan-1');
    expect(sendTool.destinationOf({ text: 'oi' }, fakeToolRunContext({ scope: { replyTo: null } }))).toBeNull();
  });
});
