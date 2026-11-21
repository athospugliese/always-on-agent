import type { MemoryScopeKind } from './memory.core';

export const SEARCH_MAX_HITS = 20;
export const SEARCH_MAX_BYTES = 8 * 1024;

export type MemoryHit = Readonly<{
  scope: MemoryScopeKind;
  path: string;
  title: string | null;
  updatedAt: Date;
  bytes: number;
  snippet: string;
}>;

const HEADING = /^#{1,6}\s+(.+)$/m;
const TITLE_FIELD = /^title:\s*(.+)$/m;

export const titleOf = (content: string): string | null => {
  const field = TITLE_FIELD.exec(content)?.[1]?.trim();
  if (field !== undefined && field !== '') {
    return field.replace(/^["']|["']$/g, '');
  }
  return HEADING.exec(content)?.[1]?.trim() ?? null;
};

export const normalizeQuery = (query: string): string => query.replace(/\s+/g, ' ').trim();

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export const renderMemoryHits = (hits: ReadonlyArray<MemoryHit>): ReadonlyArray<string> =>
  hits.map((hit) =>
    [
      `memória ${hit.scope}`,
      hit.path,
      hit.title === null ? null : `"${hit.title}"`,
      hit.updatedAt.toISOString().slice(0, 10),
      `${String(hit.bytes)} bytes`,
      hit.snippet === '' ? null : oneLine(hit.snippet),
    ]
      .filter((part): part is string => part !== null)
      .join(' · '),
  );

export const renderSearch = (
  query: string,
  lines: ReadonlyArray<string>,
  limit: number = SEARCH_MAX_BYTES,
): string => {
  if (lines.length === 0) {
    return query === '' ? 'Memória vazia.' : `Nada encontrado para "${query}".`;
  }
  const kept: string[] = [];
  let size = 0;
  for (const line of lines) {
    size += line.length + 1;
    if (size > limit) {
      return [...kept, `[Mais resultados omitidos. Refine a busca.]`].join('\n');
    }
    kept.push(line);
  }
  return [
    ...kept,
    '',
    'Abra um arquivo com memory_read ou um item da sessão com session_read (from_seq).',
  ].join('\n');
};
