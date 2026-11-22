import { z } from 'zod';
import { planSessionRead, renderOutputSlice, renderSessionRange } from '../../session/session-read.core';
import { err, ok } from '../../shared/result';
import { defineTool } from '../define-tool';

export const sessionReadTool = defineTool({
  name: 'session_read',
  description:
    'Relê trechos desta sessão. Por posição: from_seq e to_seq (até 20 itens). Para o resto de um resultado cortado ou omitido na janela: call_id e offset em bytes.',
  instructions:
    'A janela mostra só o resumo e os itens recentes; o resto da sessão continua gravado. Quando um resumo, um marcador ou um corte citar um item ou um call_id, releia com session_read antes de supor o conteúdo.',
  parameters: z.object({
    from_seq: z.number().int().nullable().default(null),
    to_seq: z.number().int().nullable().default(null),
    call_id: z.string().nullable().default(null),
    offset: z.number().int().nullable().default(null),
    session_id: z
      .string()
      .nullable()
      .default(null)
      .describe('Só na passada de dreaming: a sessão de outra conversa do agente, como aparece em memory_search.'),
  }),
  toolClass: 'read',
  approval: 'never',
  execute: async (input, { run }) => {
    if (input.session_id !== null && !run.scope.dreaming) {
      return err('session_id só vale na passada de dreaming; aqui você relê a própria sessão.');
    }
    const request = planSessionRead(input);
    if (request === null) {
      return err('Informe from_seq (e to_seq) ou call_id.');
    }
    switch (request.kind) {
      case 'range':
        return ok(renderSessionRange(await run.sessionRange(request.fromSeq, request.toSeq, input.session_id), request));
      case 'output':
        return ok(renderOutputSlice(request.callId, await run.toolOutput(request.callId), request.offset));
    }
  },
});
