import { z } from 'zod';
import { quote } from '../../core/approval/approval.core';
import { INSTRUCTIONS_PATH, planMemoryWrite, validateReadPath } from '../../core/memory/memory.core';
import { describeMemoryError } from '../../core/memory/memory.errors';
import { PROFILE_OUTSIDE_PERSON, profileFitsScope } from '../../core/memory/profile.core';
import { describeMemoryAccessError } from '../../core/routines/routines.errors';
import { err, ok } from '../../core/shared/result';
import { defineTool } from '../../core/tools/define-tool';
import type { ToolDefinition } from '../../core/tools/tool.types';

export const memoryReadTool = defineTool({
  name: 'memory_read',
  description: 'Lê um arquivo da memória do usuário, por exemplo notes/crypto.md.',
  instructions: [
    'A mensagem da run começa com instructions.md (instruções do usuário) e notes/index.md (índice das notas). Siga as instruções do usuário.',
    'Use memory_read para abrir uma nota citada no índice antes de responder sobre ela.',
  ].join('\n'),
  parameters: z.object({ path: z.string() }),
  toolClass: 'read',
  approval: 'never',
  execute: async ({ path }, { run }) => {
    const valid = validateReadPath(path);
    if (!valid.ok) {
      return err(describeMemoryError(valid.error));
    }
    const content = await run.readMemory(valid.value);
    return content === null ? err(`${path} não existe.`) : ok(content);
  },
});

export const memoryListTool = defineTool({
  name: 'memory_list',
  description: 'Lista os arquivos da memória do usuário.',
  instructions: 'memory_list mostra todos os arquivos.',
  parameters: z.object({}),
  toolClass: 'read',
  approval: 'never',
  execute: async (_input, { run }) => {
    const paths = await run.listMemory();
    return ok(paths.length === 0 ? 'Memória vazia.' : paths.join('\n'));
  },
});

export const memoryWriteTool = defineTool({
  name: 'memory_write',
  description:
    'Grava (substitui) um arquivo da memória: instructions.md, profile.md (frontmatter com o fuso da pessoa, ex.: "timezone: America/Sao_Paulo") ou notes/<nome>.md. Vale ao fim da run. Alterar instructions.md pede aprovação do usuário.',
  instructions: [
    'Quando o usuário pedir algo para sempre ("sempre", "a partir de agora", "nunca"), grave em instructions.md com memory_write, reescrevendo o arquivo inteiro.',
    'Preferências e fatos sobre temas vão para notes/<tema>.md. Ao criar ou mudar uma nota, atualize notes/index.md com uma linha por nota: "- notes/<tema>.md: <resumo curto>".',
    'Guarde só o que não dá para consultar de novo. Nunca grave segredos.',
  ].join('\n'),
  parameters: z.object({
    path: z.string(),
    content: z.string(),
    after_delivery: z
      .boolean()
      .nullable()
      .default(null)
      .describe('true = a escrita só vale se as mensagens desta run forem entregues (ex.: marcador do que foi reportado).'),
  }),
  toolClass: 'stage',
  approval: ({ path }) => path === INSTRUCTIONS_PATH,
  describeApproval: ({ path, content }) => `Alterar **${path}** para:\n${quote(content)}`,
  execute: ({ path, content, after_delivery: afterDelivery }, { run }) => {
    const access = run.checkWrite();
    if (!access.ok) {
      return err(describeMemoryAccessError(access.error));
    }
    if (!profileFitsScope(path, access.value.kind)) {
      return err(PROFILE_OUTSIDE_PERSON);
    }
    const planned = planMemoryWrite(path, content);
    if (!planned.ok) {
      return err(describeMemoryError(planned.error));
    }
    if (afterDelivery === true) {
      run.stageMemoryAfterDelivery(planned.value);
      return ok(`${path} gravado quando as mensagens desta run forem entregues.`);
    }
    run.stageMemory(planned.value);
    return ok(`${path} gravado.`);
  },
});

export const MEMORY_TOOLS: ReadonlyArray<ToolDefinition> = [memoryReadTool, memoryListTool, memoryWriteTool];
