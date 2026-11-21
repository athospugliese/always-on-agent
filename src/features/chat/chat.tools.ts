import { tool } from '@openai/agents';
import { z } from 'zod';
import { runtimeOf, type AgentRunContext } from '../../core/agent/run-context';
import { planSend } from '../../core/outbox/outbox.core';
import { describeSendError } from '../../core/outbox/outbox.errors';
import { MAX_MESSAGE_LENGTH } from './chat.core';
import { toolFailure } from '../../core/guards/tool-failure.core';

export const sendTool = tool({
  name: 'send',
  description: 'Envia uma mensagem ao usuário. A mensagem entra na outbox e é entregue depois da run.',
  parameters: z.object({ text: z.string().describe('Texto da mensagem, em markdown do Discord.') }),
  execute: ({ text }, runContext): string => {
    const context = runtimeOf(runContext);
    if (context === undefined) {
      return toolFailure('Contexto da run indisponível; mensagem não enviada.');
    }
    const planned = planSend(text, context.replyTo, MAX_MESSAGE_LENGTH);
    if (!planned.ok) {
      return toolFailure(describeSendError(planned.error));
    }
    context.queue(planned.value);
    return 'Mensagem na fila da outbox.';
  },
});

export const sendDestination = (_args: unknown, context: AgentRunContext): string | null =>
  context.replyTo === null ? null : `${context.replyTo.channel}:${context.replyTo.address}`;
