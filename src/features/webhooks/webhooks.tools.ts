import { z } from 'zod';
import { quote } from '../../core/approval';
import { err, ok } from '../../core/shared';
import { defineTool, type ToolDefinition } from '../../core/tools';
import { describeWebhookError, planWebhookPost, WEBHOOK_CHANNEL, WEBHOOK_NAME } from './webhooks.core';

const webhookPostConfig = z.strictObject({ webhooks: z.array(z.string().regex(WEBHOOK_NAME)) }).default({ webhooks: [] });

const describeWebhookPost = (allowed: ReadonlyArray<string>): string =>
  `Posta uma mensagem num webhook do Discord. Sempre pede aprovação do usuário. Webhooks: ${allowed.length === 0 ? 'nenhum liberado para este agente' : allowed.join(', ')}.`;

export const allowedWebhooks = (
  agentWebhooks: ReadonlyArray<string>,
  configured: ReadonlyArray<string>,
): ReadonlyArray<string> => agentWebhooks.filter((name) => configured.includes(name));

export const buildWebhookPostTool = (configured: ReadonlyArray<string>): ToolDefinition =>
  defineTool({
    name: 'webhook_post',
    description: describeWebhookPost([]),
    instructions: [
      'webhook_post publica em webhooks do Discord configurados pelo usuário. Toda chamada pede aprovação antes de executar.',
      'Monte a mensagem completa antes de chamar; o usuário aprova exatamente o texto proposto.',
      'Se a ação for rejeitada, avise em uma linha e não insista.',
    ].join('\n'),
    parameters: z.object({
      webhook: z.string().describe('Nome do webhook configurado.'),
      content: z.string().describe('Texto da mensagem, em markdown do Discord.'),
    }),
    toolClass: 'external',
    approval: 'always',
    config: webhookPostConfig,
    describeWith: ({ webhooks }) => describeWebhookPost(allowedWebhooks(webhooks, configured)),
    describeApproval: ({ webhook, content }) => `Postar no webhook **${webhook}**:\n${quote(content)}`,
    destinationOf: ({ webhook }) => `${WEBHOOK_CHANNEL}:${webhook}`,
    execute: ({ webhook, content }, { run, config }) => {
      const planned = planWebhookPost(webhook, content, allowedWebhooks(config.webhooks, configured));
      if (!planned.ok) {
        return err(describeWebhookError(planned.error));
      }
      run.queue(planned.value);
      return ok(`Mensagem aprovada e na fila para o webhook ${webhook}.`);
    },
  });

export const webhookTools = (configured: ReadonlyArray<string>): ReadonlyArray<ToolDefinition> => [
  buildWebhookPostTool(configured),
];
