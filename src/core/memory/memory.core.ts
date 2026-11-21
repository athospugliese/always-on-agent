import type { EventScope } from '../inbox/inbox.types';
import { err, ok, type Result } from '../shared/result';
import { describeProfileError, parseProfile, PROFILE_PATH } from './profile.core';
import type { AgentId, OrgId, PersonId } from '../shared/ids';

export const INSTRUCTIONS_PATH = 'instructions.md';
export const NOTES_INDEX_PATH = 'notes/index.md';
export const STARTUP_PATHS: ReadonlyArray<string> = [INSTRUCTIONS_PATH, NOTES_INDEX_PATH];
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

export type MemoryError =
  | Readonly<{ kind: 'invalidPath'; path: string }>
  | Readonly<{ kind: 'readOnlyPath'; path: string }>
  | Readonly<{ kind: 'tooLarge'; length: number; maxLength: number }>
  | Readonly<{ kind: 'secretDetected' }>
  | Readonly<{ kind: 'invalidProfile'; reason: string }>;

export const validateReadPath = (path: string): Result<string, MemoryError> =>
  READABLE_PATH.test(path) && !path.includes('..') ? ok(path) : err({ kind: 'invalidPath', path });

export const planMemoryWrite = (path: string, content: string): Result<MemoryWrite, MemoryError> => {
  const readable = validateReadPath(path);
  if (!readable.ok) {
    return readable;
  }
  if (path !== INSTRUCTIONS_PATH && path !== PROFILE_PATH && !WRITABLE_NOTE.test(path)) {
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

export const describeMemoryError = (error: MemoryError): string => {
  switch (error.kind) {
    case 'invalidPath':
      return `Path inválido: ${error.path}. Use minúsculas, sem "..", terminando em .md.`;
    case 'readOnlyPath':
      return `Sem permissão de escrita em ${error.path}. Só instructions.md, profile.md e notes/<nome>.md podem ser gravados.`;
    case 'tooLarge':
      return `Conteúdo com ${String(error.length)} caracteres; o limite é ${String(error.maxLength)}. Resuma.`;
    case 'secretDetected':
      return 'O conteúdo parece ter um segredo (chave, token ou webhook). Não grave segredos na memória.';
    case 'invalidProfile':
      return error.reason;
  }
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

const describeScope = (scoped: ScopedMemory): ReadonlyArray<string> =>
  STARTUP_PATHS.flatMap((path) => {
    const content = scoped.files.get(path)?.trim();
    return content === undefined || content === ''
      ? []
      : [`### ${SCOPE_TITLES[scoped.kind]} — ${path}\n${content}`];
  });

export const buildMemoryPreamble = (scopes: ReadonlyArray<ScopedMemory>): string => {
  const ordered = MEMORY_SCOPE_ORDER.flatMap((kind) => scopes.filter((scoped) => scoped.kind === kind));
  const sections = ordered.flatMap(describeScope);
  if (sections.length === 0) {
    return 'Memória carregada no início da run: (vazia)';
  }
  return [
    'Memória carregada no início da run, da mais geral para a mais específica.',
    'Em caso de conflito, a mais específica vence: pessoa vence agente, que vence organização.',
    ...sections,
  ].join('\n\n');
};
