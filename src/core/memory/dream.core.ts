import { v5 } from 'uuid';
import type { EventDescribeError } from '../inbox/inbox.errors';
import type { EventInput, InboxEvent } from '../inbox/inbox.types';
import { timerDuePayloadSchema } from '../scheduler/scheduler.core';
import { conversationIdOf, type AgentId, type ConversationId } from '../shared/ids';
import { err, ok, type Result } from '../shared/result';
import { INSTRUCTIONS_PATH, NOTES_INDEX_PATH, WIKI_INDEX_PATH } from './memory.core';
import { PROFILE_PATH } from './profile.core';

export const MEMORY_DREAM = 'memory.dream';
export const DREAM_MAX_TURNS = 30;
export const DREAM_CONVERSATION_NAMESPACE = '5b1c6f9e-3d2a-4f7b-9c8e-1a2b3c4d5e6f';

export const DREAM_TOOL_NAMES: ReadonlySet<string> = new Set(['memory_read', 'memory_search', 'session_read', 'memory_write']);

const WIKI_PAGE = /^wiki\/[a-z0-9][a-z0-9-]*\.md$/;
const DREAM_NOTE = /^notes\/[a-z0-9][a-z0-9._-]*\.md$/;
const LINK = /\[\[([a-z0-9][a-z0-9-]*)\]\]/g;
const INJECTED: ReadonlySet<string> = new Set([INSTRUCTIONS_PATH, NOTES_INDEX_PATH, PROFILE_PATH]);

export const dreamConversationOf = (agentId: AgentId): ConversationId =>
  conversationIdOf(v5(`dream:${agentId}`, DREAM_CONVERSATION_NAMESPACE));

export const isDreamWritablePath = (path: string): boolean =>
  !INJECTED.has(path) && (WIKI_PAGE.test(path) || DREAM_NOTE.test(path));

export const isWikiPath = (path: string): boolean => WIKI_PAGE.test(path);

export const isDreamTool = (name: string, toolClass: string): boolean => toolClass === 'read' || DREAM_TOOL_NAMES.has(name);

export const describeDream = (event: InboxEvent): Result<EventInput, EventDescribeError> => {
  const parsed = timerDuePayloadSchema.safeParse(event.payload);
  if (!parsed.success) {
    return err({ kind: 'invalidPayload', eventId: event.id, reason: parsed.error.message });
  }
  return ok({
    text: `Passada de dreaming agendada para ${parsed.data.dueAt}. Mensagem da rotina: ${JSON.stringify(parsed.data.note)}`,
    replyTo: null,
  });
};

const slugOf = (path: string): string => path.slice('wiki/'.length, -'.md'.length);

const linksOf = (content: string): ReadonlyArray<string> => [...content.matchAll(LINK)].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));

export type WikiLint = Readonly<{
  broken: ReadonlyArray<Readonly<{ from: string; to: string }>>;
  orphans: ReadonlyArray<string>;
}>;

export const lintWiki = (pages: ReadonlyMap<string, string>): WikiLint => {
  const wiki = [...pages].filter(([path]) => isWikiPath(path));
  const existing = new Set(wiki.map(([path]) => slugOf(path)));
  const inbound = new Set<string>();
  const broken: Array<Readonly<{ from: string; to: string }>> = [];
  for (const [path, content] of wiki) {
    for (const target of linksOf(content)) {
      if (existing.has(target)) {
        if (target !== slugOf(path)) {
          inbound.add(target);
        }
      } else {
        broken.push({ from: path, to: `wiki/${target}.md` });
      }
    }
  }
  const orphans = wiki
    .map(([path]) => path)
    .filter((path) => path !== WIKI_INDEX_PATH && !inbound.has(slugOf(path)))
    .sort();
  return { broken, orphans };
};

export type DreamFile = Readonly<{ path: string; bytes: number; updatedAt: Date }>;

export type DreamSession = Readonly<{ sessionId: string; items: number; lastAt: Date }>;

export type DreamInput = Readonly<{
  since: Date | null;
  wiki: ReadonlyMap<string, string>;
  notes: ReadonlyArray<DreamFile>;
  summaryBytes: number;
  sessions: ReadonlyArray<DreamSession>;
  maxWikiRatio: number;
}>;

const encoder = new TextEncoder();

export const wikiBytes = (wiki: ReadonlyMap<string, string>): number =>
  [...wiki].reduce((total, [path, content]) => (isWikiPath(path) ? total + encoder.encode(content).length : total), 0);

export const wikiTooLarge = (input: DreamInput): boolean => {
  const source = input.notes.reduce((total, note) => total + note.bytes, 0) + input.summaryBytes;
  return source > 0 && wikiBytes(input.wiki) > input.maxWikiRatio * source;
};

const day = (date: Date): string => date.toISOString().slice(0, 16).replace('T', ' ');

export const PROPOSALS_PATH = 'notes/propostas.md';

export const DREAM_RULES = [
  'Esta é uma passada de dreaming: você organiza a memória do agente, sem falar com ninguém.',
  'Só grave wiki/<slug>.md e notes/<tema>.md. Nunca toque em instructions.md, notes/index.md nem profile.md.',
  'Corrija as notas pelo transcript: abra as notas mudadas e confira cada regra contra os itens da sessão citados na evidência e contra as sessões com itens novos (memory_search e session_read com session_id). Se o transcript contradiz a nota, reescreva a nota com a regra certa, a evidência nova e o status.',
  'Mantenha a wiki: páginas com frontmatter (title, updated, sources), corpo curto e links [[slug]] entre páginas relacionadas. Uma página por assunto; junte duplicadas.',
  'Mantenha wiki/index.md com uma linha por página: "- [[slug]]: resumo curto".',
  'Uma página que cruza duas notas deve dizer a ligação entre elas, citando as duas em sources.',
  'Consolide só o que mudou desde a última passada; não reescreva o que continua certo.',
  `Rede de segurança das preferências: se um transcript mostra a pessoa pedindo algo para valer daqui em diante (idioma, formato, tom, horário, "sempre", "nunca") e isso não está em nenhuma nota, acrescente em ${PROPOSALS_PATH} um bloco com a regra, a linha "Evidência: session:<session_id>#<item>" e a linha "Status: não confirmado", e liste cada session:<session_id>#<item> no campo sources do frontmatter. Não repita uma proposta que já está lá. Uma proposta nunca vira instrução: só a pessoa confirma, numa conversa com o agente.`,
].join('\n');

export const buildDreamBlock = (input: DreamInput): string => {
  const lint = lintWiki(input.wiki);
  const since = input.since === null ? 'nenhuma passada anterior' : `última passada em ${day(input.since)} UTC`;
  const changed = input.since === null ? input.notes : input.notes.filter((note) => input.since !== null && note.updatedAt > input.since);
  const lines = [
    '### Passada de dreaming',
    DREAM_RULES,
    '',
    `Desde: ${since}.`,
    `Notas mudadas (${String(changed.length)}): ${changed.length === 0 ? 'nenhuma' : changed.map((note) => note.path).join(', ')}.`,
    `Sessões com itens novos (${String(input.sessions.length)}): ${
      input.sessions.length === 0
        ? 'nenhuma'
        : input.sessions.map((session) => `${session.sessionId} (${String(session.items)} itens, até ${day(session.lastAt)})`).join('; ')
    }.`,
    `Wiki: ${String([...input.wiki.keys()].filter(isWikiPath).length)} páginas, ${String(wikiBytes(input.wiki))} bytes.`,
    ...(wikiTooLarge(input)
      ? [`A wiki passou de ${String(input.maxWikiRatio)} vez o tamanho das notas e dos resumos: nesta passada funda e resuma páginas, não crie páginas novas.`]
      : []),
    ...(lint.broken.length + lint.orphans.length === 0
      ? ['Lint da wiki: nada pendente.']
      : [
          'Tarefas do lint da passada anterior:',
          ...lint.broken.map((link) => `- ${link.from} aponta para ${link.to}, que não existe: crie a página ou corrija o link.`),
          ...lint.orphans.map((path) => `- ${path} não tem nenhum link de entrada: ligue-a no índice ou numa página relacionada.`),
        ]),
  ];
  return lines.join('\n');
};
