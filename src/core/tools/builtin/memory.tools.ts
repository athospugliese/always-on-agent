import { z } from 'zod';
import { quote } from '../../approval/approval.core';
import {
  checkNoteEvidence,
  planDreamWrite,
  planMemoryWrite,
  validateReadPath,
  writeNeedsApproval,
} from '../../memory/memory.core';
import { isDreamWritablePath } from '../../memory/dream.core';
import { describeMemoryError, NOTE_EXAMPLE } from '../../memory/memory.errors';
import { PROFILE_OUTSIDE_PERSON, profileFitsScope } from '../../memory/profile.core';
import { describeMemoryAccessError } from '../../routines/routines.errors';
import { err, ok } from '../../shared/result';
import { defineTool } from '../define-tool';
import { normalizeQuery, renderMemoryHits, renderSearch } from '../../memory/search.core';
import { renderSessionHits } from '../../session/session-read.core';

export const memoryReadTool = defineTool({
  name: 'memory_read',
  description: 'Lê um arquivo da memória do usuário, por exemplo notes/crypto.md.',
  instructions: 'Use memory_read para abrir uma nota citada no índice (notes/index.md) antes de responder sobre ela.',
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

export const memorySearchTool = defineTool({
  name: 'memory_search',
  description:
    'Busca por texto nas notas, na wiki e na sessão desta conversa. Devolve só metadados (caminho, título, data, tamanho e trecho); abra o que importar com memory_read ou session_read. Com query vazia, lista todos os arquivos da memória.',
  instructions:
    'Antes de responder sobre algo que pode já ter sido dito ou anotado, busque com memory_search e abra só o que os metadados indicarem.',
  parameters: z.object({ query: z.string().describe('Palavras a buscar; vazio lista os arquivos.') }),
  toolClass: 'read',
  approval: 'never',
  execute: async ({ query }, { run }) => {
    const found = await run.searchMemory(query);
    const normalized = normalizeQuery(query);
    return ok(renderSearch(normalized, [...renderMemoryHits(found.memory), ...renderSessionHits(found.session)]));
  },
});

export const memoryWriteTool = defineTool({
  name: 'memory_write',
  description:
    'Grava (substitui) um arquivo da memória: instructions.md, profile.md (frontmatter com o fuso da pessoa, ex.: "timezone: America/Sao_Paulo") ou notes/<nome>.md. Vale ao fim da run. O instructions.md da pessoa vale direto quando ela pediu na mensagem; fora disso (agente, organização, rotina, follow-up) pede aprovação.',
  instructions: [
    'Quando o usuário pedir algo para sempre ("sempre", "a partir de agora", "nunca"), grave em instructions.md com memory_write, reescrevendo o arquivo inteiro.',
    'Preferências e fatos sobre temas vão para notes/<tema>.md. Ao criar ou mudar uma nota, atualize notes/index.md com uma linha por nota: "- notes/<tema>.md: <resumo curto>".',
    'Nota sobre a pessoa tem sempre a regra, uma linha "Evidência: ..." e uma linha "Status: confirmado" ou "Status: não confirmado". Exemplo:',
    NOTE_EXAMPLE,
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
  approval: ({ path }, scope) => writeNeedsApproval(path, scope?.event ?? null, scope?.personSpoke ?? false),
  describeApproval: ({ path, content }) => `Alterar **${path}** para:\n${quote(content)}`,
  execute: ({ path, content, after_delivery: afterDelivery }, { run }) => {
    const access = run.checkWrite();
    if (!access.ok) {
      return err(describeMemoryAccessError(access.error));
    }
    if (!profileFitsScope(path, access.value.kind)) {
      return err(PROFILE_OUTSIDE_PERSON);
    }
    if (run.scope.dreaming && !isDreamWritablePath(path)) {
      return err(`Na passada de dreaming só wiki/<slug>.md e notes/<tema>.md podem ser gravados, nunca ${path}.`);
    }
    const planned = run.scope.dreaming ? planDreamWrite(path, content) : planMemoryWrite(path, content);
    if (!planned.ok) {
      return err(describeMemoryError(planned.error));
    }
    const evidenced = checkNoteEvidence(planned.value, access.value.kind);
    if (!evidenced.ok) {
      return err(describeMemoryError(evidenced.error));
    }
    if (afterDelivery === true) {
      run.stageMemoryAfterDelivery(planned.value);
      return ok(`${path} gravado quando as mensagens desta run forem entregues.`);
    }
    run.stageMemory(planned.value);
    return ok(`${path} gravado.`);
  },
});
