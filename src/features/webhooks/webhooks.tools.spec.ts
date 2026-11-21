import { describe, expect, it } from 'vitest';
import { toolFailure } from '../../core/guards/tool-failure.core';
import { err, ok } from '../../core/shared/result';
import { fakeToolRunContext, runTool, type FakeToolRunContext } from '../../testing/run-tool';
import { allowedWebhooks, buildWebhookPostTool } from './webhooks.tools';

const webhookPost = buildWebhookPostTool(['anuncios', 'releases']);

const agentWith = (webhooks: ReadonlyArray<string>): FakeToolRunContext =>
  fakeToolRunContext({ scope: { toolConfig: { webhook_post: { webhooks } } } });

describe('allowedWebhooks', () => {
  it('keeps the webhooks of the agent that are also configured in the environment', () => {
    expect(allowedWebhooks(['releases', 'fantasma', 'anuncios'], ['anuncios', 'releases', 'outro'])).toEqual([
      'releases',
      'anuncios',
    ]);
    expect(allowedWebhooks([], ['anuncios'])).toEqual([]);
    expect(allowedWebhooks(['anuncios'], [])).toEqual([]);
  });
});

describe('webhook_post', () => {
  it('is an external tool that always asks approval', () => {
    expect(webhookPost).toMatchObject({ name: 'webhook_post', toolClass: 'external', keptInReadOnly: false });
    expect(webhookPost.needsApproval({ webhook: 'anuncios', content: 'oi' })).toBe(true);
  });

  it('queues the trimmed message on the webhook channel when the agent may use that webhook', async () => {
    const context = agentWith(['anuncios']);
    expect(await runTool(webhookPost, { webhook: 'anuncios', content: ' Deploy feito ' }, context)).toBe(
      'Mensagem aprovada e na fila para o webhook anuncios.',
    );
    expect(context.queuedDrafts()).toEqual([
      { channel: 'webhook', kind: 'message', body: { address: 'anuncios', text: 'Deploy feito' } },
    ]);
  });

  it('refuses a webhook that the agent does not list, and names the ones it may use', async () => {
    const context = agentWith(['anuncios']);
    expect(await runTool(webhookPost, { webhook: 'releases', content: 'oi' }, context)).toBe(
      toolFailure('Webhook releases não existe. Disponíveis: anuncios.'),
    );
    expect(context.queuedDrafts()).toEqual([]);
  });

  it('refuses a webhook that the agent lists but the environment does not configure', async () => {
    const context = agentWith(['anuncios', 'fantasma']);
    expect(await runTool(webhookPost, { webhook: 'fantasma', content: 'oi' }, context)).toBe(
      toolFailure('Webhook fantasma não existe. Disponíveis: anuncios.'),
    );
    expect(context.queuedDrafts()).toEqual([]);
  });

  it('allows no webhook to an agent without the config trecho', async () => {
    const context = fakeToolRunContext();
    expect(await runTool(webhookPost, { webhook: 'anuncios', content: 'oi' }, context)).toBe(
      toolFailure('Nenhum webhook liberado para este agente.'),
    );
    expect(context.queuedDrafts()).toEqual([]);
  });

  it('fails on empty content', async () => {
    expect(await runTool(webhookPost, { webhook: 'anuncios', content: '  ' }, agentWith(['anuncios']))).toBe(
      toolFailure('O conteúdo está vazio.'),
    );
  });

  it('accepts a list of names or no trecho as config, and nothing else', () => {
    expect(webhookPost.checkConfig({ webhooks: ['anuncios'] })).toEqual(ok(undefined));
    expect(webhookPost.checkConfig({ webhooks: [] })).toEqual(ok(undefined));
    expect(webhookPost.checkConfig(undefined)).toEqual(ok(undefined));
    expect(webhookPost.checkConfig({})).toMatchObject({ ok: false });
    expect(webhookPost.checkConfig({ webhooks: 'anuncios' })).toMatchObject({ ok: false });
    expect(webhookPost.checkConfig({ webhooks: ['anuncios'], urls: ['https://exemplo'] })).toMatchObject({ ok: false });
    expect(webhookPost.checkConfig({ webhooks: ['https://discord.com/api/webhooks/1/abc'] })).toMatchObject({ ok: false });
    expect(webhookPost.checkConfig({ webhook: ['anuncios'] })).toEqual(err(expect.stringContaining('webhook')));
  });

  it('describes itself with the webhooks the agent may use', () => {
    expect(webhookPost.descriptionFor({ webhooks: ['releases', 'fantasma'] })).toBe(
      'Posta uma mensagem num webhook do Discord. Sempre pede aprovação do usuário. Webhooks: releases.',
    );
    expect(webhookPost.descriptionFor(undefined)).toBe(
      'Posta uma mensagem num webhook do Discord. Sempre pede aprovação do usuário. Webhooks: nenhum liberado para este agente.',
    );
    expect(webhookPost.description).toBe(webhookPost.descriptionFor(undefined));
    expect(webhookPost.descriptionFor({ webhooks: 'anuncios' })).toBe(webhookPost.description);
  });

  it('names the webhook as its destination', () => {
    const context = agentWith(['anuncios']);
    expect(webhookPost.destinationOf({ webhook: 'anuncios', content: 'oi' }, context)).toBe('webhook:anuncios');
    expect(webhookPost.destinationOf({ webhook: 'releases', content: 'oi' }, context)).toBe('webhook:releases');
    expect(webhookPost.destinationOf({ content: 'oi' }, context)).toBeNull();
  });

  it('describes the approval request with the webhook and the quoted content', () => {
    const args = { webhook: 'anuncios', content: 'oi\ntudo' };
    expect(webhookPost.describeApproval(args)).toBe('Postar no webhook **anuncios**:\n> oi\n> tudo');
  });
});
