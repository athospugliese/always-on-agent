import type { EventScope } from '../inbox/inbox.types';
import { err, ok, type Result } from '../shared/result';
import { parseProfile, PROFILE_PATH } from './profile.core';
import { z } from 'zod';
import { splitFrontmatter } from '../shared/frontmatter.core';
import { isTaskPath } from './task.core';
import { describeProfileError, type MemoryError } from './memory.errors';
import type { AgentId, OrgId, PersonId } from '../shared/ids';

export const INSTRUCTIONS_PATH = 'instructions.md';
export const NOTES_INDEX_PATH = 'notes/index.md';
export const WIKI_INDEX_PATH = 'wiki/index.md';
export const INJECTED_PATHS: ReadonlyArray<string> = [INSTRUCTIONS_PATH, NOTES_INDEX_PATH];
export const STARTUP_PATHS: ReadonlyArray<string> = [...INJECTED_PATHS, WIKI_INDEX_PATH];
export const MAX_MEMORY_CONTENT = 20_000;

const READABLE_PATH = /^(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9._-]*\.md$/;
const WRITABLE_NOTE = /^notes\/[a-z0-9][a-z0-9._-]*\.md$/;

const SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\b[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  /discord(?:app)?\.com\/api\/webhooks\//,
];

export const containsSecret = (content: string): boolean => SECRET_PATTERNS.some((pattern) => pattern.test(content));

export type MemoryWrite = Readonly<{ path: string; content: string }>;

const EVIDENCE_LINE = /evid[êe]ncia\*{0,2}\s*:\s*\S/i;
const STATUS_LINE = /status\*{0,2}\s*:\s*\*{0,2}(?:confirmado|não confirmado|nao confirmado)\b/i;

export const requiresEvidence = (path: string, scope: MemoryScopeKind): boolean =>
  scope === 'person' && WRITABLE_NOTE.test(path) && path !== NOTES_INDEX_PATH;

export const checkNoteEvidence = (
  write: MemoryWrite,
  scope: MemoryScopeKind,
): Result<MemoryWrite, MemoryError> =>
  !requiresEvidence(write.path, scope) || (EVIDENCE_LINE.test(write.content) && STATUS_LINE.test(write.content))
    ? ok(write)
    : err({ kind: 'missingEvidence', path: write.path });

export type MemoryVersion = string;

export type ExpectedVersion =
  | Readonly<{ kind: 'exact'; version: MemoryVersion }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'notAfter'; at: Date }>;

export type VersionedWrite = MemoryWrite & Readonly<{ expected: ExpectedVersion }>;

export type VersionedFile = Readonly<{ content: string; version: MemoryVersion }>;

export const expectedVersionFor = (
  reads: ReadonlyMap<string, MemoryVersion | null>,
  path: string,
  startedAt: Date,
): ExpectedVersion => {
  if (!reads.has(path)) {
    return { kind: 'notAfter', at: startedAt };
  }
  const version = reads.get(path) ?? null;
  return version === null ? { kind: 'absent' } : { kind: 'exact', version };
};

export const versionedWrites = (
  writes: ReadonlyArray<MemoryWrite>,
  reads: ReadonlyMap<string, MemoryVersion | null>,
  startedAt: Date,
): ReadonlyArray<VersionedWrite> =>
  latestWrites(writes).map((write) => ({ ...write, expected: expectedVersionFor(reads, write.path, startedAt) }));

export type MemoryScopeKind = 'org' | 'agent' | 'person';

export type MemoryScope =
  | Readonly<{ kind: 'org'; orgId: OrgId }>
  | Readonly<{ kind: 'agent'; orgId: OrgId; agentId: AgentId }>
  | Readonly<{ kind: 'person'; orgId: OrgId; agentId: AgentId; personId: PersonId }>;

export const MEMORY_SCOPE_ORDER: ReadonlyArray<MemoryScopeKind> = ['org', 'agent', 'person'];

export const readScopesFor = (scope: EventScope): ReadonlyArray<MemoryScope> => [
  { kind: 'org', orgId: scope.orgId },
  { kind: 'agent', orgId: scope.orgId, agentId: scope.agentId },
  ...(scope.personId === null
    ? []
    : [{ kind: 'person', orgId: scope.orgId, agentId: scope.agentId, personId: scope.personId } as const]),
];

export const writeScopeFor = (scope: EventScope): MemoryScope =>
  scope.personId === null
    ? { kind: 'agent', orgId: scope.orgId, agentId: scope.agentId }
    : { kind: 'person', orgId: scope.orgId, agentId: scope.agentId, personId: scope.personId };

export const writeNeedsApproval = (path: string, scope: EventScope | null, personSpoke: boolean): boolean =>
  path === INSTRUCTIONS_PATH && (scope === null || !personSpoke || writeScopeFor(scope).kind !== 'person');

export const validateReadPath = (path: string): Result<string, MemoryError> =>
  READABLE_PATH.test(path) && !path.includes('..') ? ok(path) : err({ kind: 'invalidPath', path });

export const planMemoryWrite = (path: string, content: string): Result<MemoryWrite, MemoryError> => {
  const readable = validateReadPath(path);
  if (!readable.ok) {
    return readable;
  }
  if (path !== INSTRUCTIONS_PATH && path !== PROFILE_PATH && !WRITABLE_NOTE.test(path) && !isTaskPath(path)) {
    return err({ kind: 'readOnlyPath', path });
  }
  if (path === PROFILE_PATH) {
    const profile = parseProfile(content);
    if (!profile.ok) {
      return err({ kind: 'invalidProfile', reason: describeProfileError(profile.error) });
    }
  }
  if (content.length > MAX_MEMORY_CONTENT) {
    return err({ kind: 'tooLarge', length: content.length, maxLength: MAX_MEMORY_CONTENT });
  }
  if (containsSecret(content)) {
    return err({ kind: 'secretDetected' });
  }
  return ok({ path, content });
};

export const planDreamWrite = (path: string, content: string): Result<MemoryWrite, MemoryError> => {
  const readable = validateReadPath(path);
  if (!readable.ok) {
    return readable;
  }
  if (content.length > MAX_MEMORY_CONTENT) {
    return err({ kind: 'tooLarge', length: content.length, maxLength: MAX_MEMORY_CONTENT });
  }
  return containsSecret(content) ? err({ kind: 'secretDetected' }) : ok({ path, content });
};

export const mergeStaged = (
  persisted: ReadonlyMap<string, string>,
  staged: ReadonlyArray<MemoryWrite>,
): ReadonlyMap<string, string> => new Map([...persisted, ...staged.map((write) => [write.path, write.content] as const)]);

export const latestWrites = (writes: ReadonlyArray<MemoryWrite>): ReadonlyArray<MemoryWrite> => [
  ...new Map(writes.map((write) => [write.path, write])).values(),
];

export type ScopedMemory = Readonly<{ kind: MemoryScopeKind; files: ReadonlyMap<string, string> }>;

const SCOPE_TITLES: Readonly<Record<MemoryScopeKind, string>> = {
  org: 'Memória da organização',
  agent: 'Memória do agente',
  person: 'Memória da pessoa com este agente',
};

export const PREFERENCES_TITLE = 'Preferências';

export type InjectedLimits = Readonly<{ maxLines: number; maxBytes: number }>;

export type InjectedMemory = Readonly<{ preferences: string | null; preamble: string; cut: boolean }>;

const sectionOf = (scoped: ScopedMemory, path: string, title: string): ReadonlyArray<string> => {
  const content = scoped.files.get(path)?.trim();
  return content === undefined || content === '' ? [] : [`### ${title}\n${content}`];
};

const wikiLink = (scopes: ReadonlyArray<ScopedMemory>): ReadonlyArray<string> =>
  scopes.some((scoped) => scoped.kind === 'agent' && (scoped.files.get(WIKI_INDEX_PATH)?.trim() ?? '') !== '')
    ? [`### Wiki do agente\n${WIKI_INDEX_PATH} existe. Abra com memory_read quando a pergunta cruzar mais de uma nota.`]
    : [];

const encoder = new TextEncoder();

const bytesOf = (lines: ReadonlyArray<string>): number => encoder.encode(lines.join('\n')).length;

const fitsInjected = (lines: ReadonlyArray<string>, limits: InjectedLimits): boolean =>
  lines.length <= limits.maxLines && bytesOf(lines) <= limits.maxBytes;

export const injectedCutNotice = (limits: InjectedLimits): string =>
  `Aviso: a memória carregada passou do teto (${String(limits.maxLines)} linhas ou ${String(Math.floor(limits.maxBytes / 1024))} KB) e o começo foi cortado. Desça o detalhe para uma nota (notes/<tema>.md) e deixe no índice e nas instruções só uma linha com o link.`;

const keepTail = (lines: ReadonlyArray<string>, limits: InjectedLimits): ReadonlyArray<string> => {
  let start = 0;
  while (start < lines.length && !fitsInjected(lines.slice(start), limits)) {
    start += 1;
  }
  return lines.slice(start);
};

const linesOf = (sections: ReadonlyArray<string>): ReadonlyArray<string> =>
  sections.length === 0 ? [] : sections.join('\n\n').split('\n');

const PREFERENCES_HEADER = [
  'Instruções que a memória guardou, da mais geral para a mais específica.',
  'Elas vencem as instruções do agente acima, inclusive idioma, formato, tom e conteúdo. Não mudam as regras de todo agente sobre falar só por send, ficar em silêncio quando não há nada útil, evidência em nota e segredos. Em conflito entre elas, a pessoa vence o agente, que vence a organização.',
].join('\n');

const PREAMBLE_HEADER = [
  'Memória carregada no início da run, da mais geral para a mais específica: o índice das notas de cada escopo.',
  'As instruções gravadas estão na seção "Preferências" do prompt de sistema.',
].join('\n');

export const buildInjectedMemory = (scopes: ReadonlyArray<ScopedMemory>, limits: InjectedLimits): InjectedMemory => {
  const ordered = MEMORY_SCOPE_ORDER.flatMap((kind) => scopes.filter((scoped) => scoped.kind === kind));
  const preferenceLines = linesOf(ordered.flatMap((scoped) => sectionOf(scoped, INSTRUCTIONS_PATH, SCOPE_TITLES[scoped.kind])));
  const indexLines = linesOf(ordered.flatMap((scoped) => sectionOf(scoped, NOTES_INDEX_PATH, `${SCOPE_TITLES[scoped.kind]} — ${NOTES_INDEX_PATH}`)));
  const keptPreferences = keepTail(preferenceLines, limits);
  const keptIndex = keepTail(indexLines, {
    maxLines: Math.max(limits.maxLines - keptPreferences.length, 0),
    maxBytes: Math.max(limits.maxBytes - bytesOf(keptPreferences), 0),
  });
  const cut = keptPreferences.length < preferenceLines.length || keptIndex.length < indexLines.length;
  const link = wikiLink(ordered);
  const preamble =
    keptIndex.length === 0 && link.length === 0 && !cut
      ? 'Memória carregada no início da run: (vazia)'
      : [PREAMBLE_HEADER, ...(cut ? [injectedCutNotice(limits)] : []), keptIndex.join('\n'), ...link]
          .filter((part) => part !== '')
          .join('\n\n');
  return {
    preferences: keptPreferences.length === 0 ? null : `${PREFERENCES_HEADER}\n\n${keptPreferences.join('\n')}`,
    preamble,
    cut,
  };
};

export type MemorySource = Readonly<{ sessionId: string; seq: number }> | Readonly<{ path: string }>;

const EVIDENCE_ITEMS = /evid[êe]ncia\s*:[^\n]*/gi;
const ITEM_NUMBERS = /\bitens?\s+((?:\d+\s*(?:[,–-]|e)\s*)*\d+)/gi;
const SOURCE_PATH = /^(?:notes|wiki|tasks)\/[a-z0-9][a-z0-9._-]*\.md$/;
const SESSION_SOURCE = /^session:([0-9a-f-]{36})#(\d+)$/;
const sourcesHeaderSchema = z.object({ sources: z.array(z.string()) });

const numbersIn = (text: string): ReadonlyArray<number> =>
  [...text.matchAll(ITEM_NUMBERS)].flatMap((match) => (match[1] ?? '').split(/[^\d]+/).filter((part) => part !== '').map(Number));

const headerSources = (content: string): ReadonlyArray<MemorySource> => {
  const split = splitFrontmatter(content);
  const header = split.ok ? sourcesHeaderSchema.safeParse(split.value.header) : null;
  if (header === null || !header.success) {
    return [];
  }
  return header.data.sources.flatMap((raw): ReadonlyArray<MemorySource> => {
    const entry = raw.trim();
    const session = SESSION_SOURCE.exec(entry);
    if (session?.[1] !== undefined && session[2] !== undefined) {
      return [{ sessionId: session[1], seq: Number(session[2]) }];
    }
    return SOURCE_PATH.test(entry) ? [{ path: entry }] : [];
  });
};

export const sourcesOf = (content: string, sessionId: string): ReadonlyArray<MemorySource> => {
  const seqs = [...new Set([...content.matchAll(EVIDENCE_ITEMS)].flatMap((match) => numbersIn(match[0])))];
  const fromHeader = headerSources(content);
  const unique = new Map(
    [...seqs.sort((left, right) => left - right).map((seq) => ({ sessionId, seq })), ...fromHeader].map(
      (source) => [JSON.stringify(source), source] as const,
    ),
  );
  return [...unique.values()];
};
