import { tool } from '@openai/agents';
import { z } from 'zod';
import { runtimeOf } from '../../core/agent/run-context';
import { INSTRUCTIONS_PATH, planMemoryWrite, validateReadPath } from '../../core/memory/memory.core';
import { describeMemoryError } from '../../core/memory/memory.errors';
import { toolFailure } from '../../core/guards/tool-failure.core';
import { PROFILE_OUTSIDE_PERSON, profileFitsScope } from '../../core/memory/profile.core';
import { describeMemoryAccessError } from '../../core/routines/routines.errors';

const contextOf = runtimeOf;

const NO_CONTEXT = toolFailure('Contexto da run indisponível.');

export const memoryReadTool = tool({
  name: 'memory_read',
  description: 'Lê um arquivo da memória do usuário, por exemplo notes/crypto.md.',
  parameters: z.object({ path: z.string() }),
  execute: async ({ path }, runContext): Promise<string> => {
    const context = contextOf(runContext);
    if (context === undefined) {
      return NO_CONTEXT;
    }
    const valid = validateReadPath(path);
    if (!valid.ok) {
      return toolFailure(describeMemoryError(valid.error));
    }
    return (await context.readMemory(valid.value)) ?? toolFailure(`${path} não existe.`);
  },
});

export const memoryListTool = tool({
  name: 'memory_list',
  description: 'Lista os arquivos da memória do usuário.',
  parameters: z.object({}),
  execute: async (_input, runContext): Promise<string> => {
    const context = contextOf(runContext);
    if (context === undefined) {
      return NO_CONTEXT;
    }
    const paths = await context.listMemory();
    return paths.length === 0 ? 'Memória vazia.' : paths.join('\n');
  },
});

export const memoryWriteTool = tool({
  name: 'memory_write',
  description:
    'Grava (substitui) um arquivo da memória: instructions.md, profile.md (frontmatter com o fuso da pessoa, ex.: "timezone: America/Sao_Paulo") ou notes/<nome>.md. Vale ao fim da run. Alterar instructions.md pede aprovação do usuário.',
  parameters: z.object({
    path: z.string(),
    content: z.string(),
    after_delivery: z
      .boolean()
      .nullable()
      .default(null)
      .describe('true = a escrita só vale se as mensagens desta run forem entregues (ex.: marcador do que foi reportado).'),
  }),
  needsApproval: (_runContext, { path }) => Promise.resolve(path === INSTRUCTIONS_PATH),
  execute: ({ path, content, after_delivery: afterDelivery }, runContext): string => {
    const context = contextOf(runContext);
    if (context === undefined) {
      return NO_CONTEXT;
    }
    const access = context.checkWrite();
    if (!access.ok) {
      return toolFailure(describeMemoryAccessError(access.error));
    }
    if (!profileFitsScope(path, access.value.kind)) {
      return toolFailure(PROFILE_OUTSIDE_PERSON);
    }
    const planned = planMemoryWrite(path, content);
    if (!planned.ok) {
      return toolFailure(describeMemoryError(planned.error));
    }
    if (afterDelivery === true) {
      context.stageMemoryAfterDelivery(planned.value);
      return `${path} gravado quando as mensagens desta run forem entregues.`;
    }
    context.stageMemory(planned.value);
    return `${path} gravado.`;
  },
});
