import { z } from 'zod';
import { MAX_MESSAGE_LENGTH, planSend } from '../../outbox/outbox.core';
import { describeSendError } from '../../outbox/outbox.errors';
import { err, ok } from '../../shared/result';
import { defineTool } from '../define-tool';
import { REPLY_TOOL_NAME } from '../tools.core';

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
