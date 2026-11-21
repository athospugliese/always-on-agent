import { z } from 'zod';
import { quote } from '../../core/approval/approval.core';
import { err, ok } from '../../core/shared/result';
import { defineTool } from '../../core/tools/define-tool';
import type { ToolDefinition } from '../../core/tools/tool.types';
import { describeWebhookError, planWebhookPost, WEBHOOK_CHANNEL } from './webhooks.core';

export const buildWebhookPostTool = (available: ReadonlyArray<string>): ToolDefinition =>
  defineTool({
    name: 'webhook_post',
    description: `Posta uma mensagem num webhook do Discord. Sempre pede aprovação do usuário. Webhooks: ${available.length === 0 ? 'nenhum configurado' : available.join(', ')}.`,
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
    describeApproval: ({ webhook, content }) => `Postar no webhook **${webhook}**:\n${quote(content)}`,
    destinationOf: ({ webhook }) => `${WEBHOOK_CHANNEL}:${webhook}`,
    execute: ({ webhook, content }, { run }) => {
      const planned = planWebhookPost(webhook, content, available);
      if (!planned.ok) {
        return err(describeWebhookError(planned.error));
      }
      run.queue(planned.value);
      return ok(`Mensagem aprovada e na fila para o webhook ${webhook}.`);
    },
  });

export const webhookTools = (available: ReadonlyArray<string>): ReadonlyArray<ToolDefinition> => [
  buildWebhookPostTool(available),
];
