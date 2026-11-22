import { describe, expect, it } from 'vitest';
import { renderMemoryHits, renderSearch, titleOf } from './search.core';

describe('titleOf', () => {
  it('reads a frontmatter title, then the first heading', () => {
    expect(titleOf('---\ntitle: Deploy\n---\ncorpo')).toBe('Deploy');
    expect(titleOf('# Crypto\ntexto')).toBe('Crypto');
    expect(titleOf('sem título')).toBeNull();
  });
});

describe('renderSearch', () => {
  it('renders metadata lines and stops at the byte limit', () => {
    const lines = renderMemoryHits(
      ['a', 'b', 'c'].map((name) => ({
        scope: 'agent' as const,
        path: `notes/${name}.md`,
        title: null,
        updatedAt: new Date('2026-11-21T00:00:00.000Z'),
        bytes: 10,
        snippet: 'trecho',
      })),
    );
    expect(lines[0]).toBe('memória agent · notes/a.md · 2026-11-21 · 10 bytes · trecho');
    expect(renderSearch('x', lines, 70)).toContain('[Mais resultados omitidos. Refine a busca.]');
    expect(renderSearch('x', [])).toBe('Nada encontrado para "x".');
  });
});
