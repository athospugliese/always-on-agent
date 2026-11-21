import { tool } from '@openai/agents';
import { z } from 'zod';
import { runtimeOf } from '../../core/agent/run-context';
import { describeWebhookError, planWebhookPost } from './webhooks.core';
import { toolFailure } from '../../core/guards/tool-failure.core';

export const buildWebhookPostTool = (available: ReadonlyArray<string>) =>
  tool({
    name: 'webhook_post',
    description: `Posta uma mensagem num webhook do Discord. Sempre pede aprovação do usuário. Webhooks: ${available.length === 0 ? 'nenhum configurado' : available.join(', ')}.`,
    parameters: z.object({
      webhook: z.string().describe('Nome do webhook configurado.'),
      content: z.string().describe('Texto da mensagem, em markdown do Discord.'),
    }),
    needsApproval: true,
    execute: ({ webhook, content }, runContext): string => {
      const context = runtimeOf(runContext);
      if (context === undefined) {
        return toolFailure('Contexto da run indisponível.');
      }
      const planned = planWebhookPost(webhook, content, available);
      if (!planned.ok) {
        return toolFailure(describeWebhookError(planned.error));
      }
      context.queue(planned.value);
      return `Mensagem aprovada e na fila para o webhook ${webhook}.`;
    },
  });

const webhookArgs = z.object({ webhook: z.string() });

export const webhookDestination = (args: unknown): string | null => {
  const parsed = webhookArgs.safeParse(args);
  return parsed.success ? `webhook:${parsed.data.webhook}` : null;
};
