import { z } from 'zod';
import { planSend } from '../../core/outbox/outbox.core';
import { describeSendError } from '../../core/outbox/outbox.errors';
import { err, ok } from '../../core/shared/result';
import { defineTool } from '../../core/tools/define-tool';
import type { ToolDefinition } from '../../core/tools/tool.types';
import { REPLY_TOOL_NAME } from '../../core/tools/tools.core';
import { MAX_MESSAGE_LENGTH } from './chat.core';

export const sendTool = defineTool({
  name: REPLY_TOOL_NAME,
  description: 'Envia uma mensagem ao usuário. A mensagem entra na outbox e é entregue depois da run.',
  instructions: [
    'Eventos message.received são mensagens do usuário no Discord.',
    'Para responder, chame send uma vez com o texto completo. A resposta vai para o canal de onde veio a última mensagem.',
    'Várias mensagens no mesmo lote pedem uma única resposta que cubra todas.',
  ].join('\n'),
  parameters: z.object({ text: z.string().describe('Texto da mensagem, em markdown do Discord.') }),
  toolClass: 'external',
  approval: 'never',
  keptInReadOnly: true,
  destinationOf: (_input, { run }) =>
    run.scope.replyTo === null ? null : `${run.scope.replyTo.channel}:${run.scope.replyTo.address}`,
  execute: ({ text }, { run }) => {
    const planned = planSend(text, run.scope.replyTo, MAX_MESSAGE_LENGTH);
    if (!planned.ok) {
      return err(describeSendError(planned.error));
    }
    run.queue(planned.value);
    return ok('Mensagem na fila da outbox.');
  },
});

export const CHAT_TOOLS: ReadonlyArray<ToolDefinition> = [sendTool];
