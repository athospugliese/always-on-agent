import { describe, expect, it } from 'vitest';
import { describeApprovalRequest } from '../../core/approval/approval.core';
import { toolFailure } from '../../core/guards/tool-failure.core';
import { fakeToolRunContext, runTool } from '../../testing/run-tool';
import { buildWebhookPostTool } from './webhooks.tools';

const webhookPost = buildWebhookPostTool(['anuncios', 'releases']);

describe('webhook_post', () => {
  it('is an external tool that always asks approval and lists the webhooks it knows', () => {
    expect(webhookPost).toMatchObject({ name: 'webhook_post', toolClass: 'external', keptInReadOnly: false });
    expect(webhookPost.needsApproval({ webhook: 'anuncios', content: 'oi' })).toBe(true);
    expect(webhookPost.description).toContain('Webhooks: anuncios, releases.');
    expect(buildWebhookPostTool([]).description).toContain('Webhooks: nenhum configurado.');
  });

  it('queues the trimmed message on the webhook channel', async () => {
    const context = fakeToolRunContext();
    expect(await runTool(webhookPost, { webhook: 'anuncios', content: ' Deploy feito ' }, context)).toBe(
      'Mensagem aprovada e na fila para o webhook anuncios.',
    );
    expect(context.queuedDrafts()).toEqual([
      { channel: 'webhook', kind: 'message', body: { address: 'anuncios', text: 'Deploy feito' } },
    ]);
  });

  it('fails on an unknown webhook and on empty content', async () => {
    const context = fakeToolRunContext();
    expect(await runTool(webhookPost, { webhook: 'outro', content: 'oi' }, context)).toBe(
      toolFailure('Webhook outro não existe. Disponíveis: anuncios, releases.'),
    );
    expect(await runTool(webhookPost, { webhook: 'anuncios', content: '  ' }, context)).toBe(
      toolFailure('O conteúdo está vazio.'),
    );
    expect(await runTool(buildWebhookPostTool([]), { webhook: 'anuncios', content: 'oi' }, context)).toBe(
      toolFailure('Nenhum webhook configurado.'),
    );
    expect(context.queuedDrafts()).toEqual([]);
  });

  it('names the webhook as its destination', () => {
    const context = fakeToolRunContext();
    expect(webhookPost.destinationOf({ webhook: 'anuncios', content: 'oi' }, context)).toBe('webhook:anuncios');
    expect(webhookPost.destinationOf({ content: 'oi' }, context)).toBeNull();
  });

  it('describes the approval request with the same text as before', () => {
    const args = { webhook: 'anuncios', content: 'oi\ntudo' };
    expect(webhookPost.describeApproval(args)).toBe('Postar no webhook **anuncios**:\n> oi\n> tudo');
    expect(webhookPost.describeApproval(args)).toBe(
      describeApprovalRequest({ callId: 'call-1', toolName: 'webhook_post', arguments: args }),
    );
  });
});
