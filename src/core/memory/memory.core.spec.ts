import { describe, expect, it } from 'vitest';
import { err, ok } from '../shared/result';
import {
  buildInjectedMemory,
  expectedVersionFor,
  injectedCutNotice,
  latestWrites,
  mergeStaged,
  planMemoryWrite,
  sourcesOf,
  validateReadPath,
  versionedWrites,
} from './memory.core';

describe('validateReadPath', () => {
  it('accepts nested markdown paths and rejects traversal', () => {
    expect(validateReadPath('sent/recent.md')).toEqual(ok('sent/recent.md'));
    expect(validateReadPath('../secret.md')).toEqual(err({ kind: 'invalidPath', path: '../secret.md' }));
    expect(validateReadPath('notes/x.txt').ok).toBe(false);
  });
});

describe('planMemoryWrite', () => {
  it('allows instructions and single-level notes', () => {
    expect(planMemoryWrite('instructions.md', 'curto')).toEqual(ok({ path: 'instructions.md', content: 'curto' }));
    expect(planMemoryWrite('notes/crypto.md', 'menos').ok).toBe(true);
  });

  it('blocks other areas and oversized content', () => {
    expect(planMemoryWrite('sent/recent.md', 'x')).toEqual(err({ kind: 'readOnlyPath', path: 'sent/recent.md' }));
    expect(planMemoryWrite('notes/a/b.md', 'x')).toEqual(err({ kind: 'readOnlyPath', path: 'notes/a/b.md' }));
    expect(planMemoryWrite('notes/a.md', 'x'.repeat(20_001)).ok).toBe(false);
  });
});

describe('secret detection', () => {
  it('rejects API keys, Discord tokens and webhooks', () => {
    expect(planMemoryWrite('notes/a.md', 'chave sk-abcdefghijklmnopqrstuv')).toEqual(err({ kind: 'secretDetected' }));
    expect(planMemoryWrite('notes/a.md', 'AAAAAAAAAAAAAAAAAAAAAAAAAA.BcDeFg.hhhhhhhhhhhhhhhhhhhhhhhhhhhhhh').ok).toBe(false);
    expect(planMemoryWrite('notes/a.md', 'https://discord.com/api/webhooks/1/abc').ok).toBe(false);
    expect(planMemoryWrite('notes/a.md', 'menos crypto, mais IA').ok).toBe(true);
  });
});

describe('mergeStaged and latestWrites', () => {
  it('lets staged writes win and keeps only the last write per path', () => {
    const staged = [
      { path: 'notes/a.md', content: '1' },
      { path: 'notes/a.md', content: '2' },
    ];
    expect(mergeStaged(new Map([['notes/a.md', '0']]), staged).get('notes/a.md')).toBe('2');
    expect(latestWrites(staged)).toEqual([{ path: 'notes/a.md', content: '2' }]);
  });
});

const WIDE = { maxLines: 1000, maxBytes: 1_000_000 };

describe('buildInjectedMemory', () => {
  it('cuts the most general index lines first when the injected context passes the cap and warns the agent', () => {
    const notes = Array.from({ length: 10 }, (_, index) => `- notes/n${String(index)}.md`).join('\n');
    const injected = buildInjectedMemory(
      [
        { kind: 'org', files: new Map([['notes/index.md', '- notes/da-org.md']]) },
        { kind: 'person', files: new Map([['notes/index.md', notes]]) },
      ],
      { maxLines: 5, maxBytes: 10_000 },
    );
    expect(injected.cut).toBe(true);
    expect(injected.preamble).toContain(injectedCutNotice({ maxLines: 5, maxBytes: 10_000 }));
    expect(injected.preamble).not.toContain('notes/da-org.md');
    expect(injected.preamble).toContain('- notes/n9.md');
  });

  it('keeps the preferences ahead of the index when both do not fit', () => {
    const injected = buildInjectedMemory(
      [
        { kind: 'person', files: new Map([['instructions.md', 'responda em inglês'], ['notes/index.md', '- notes/a.md\n- notes/b.md']]) },
      ],
      { maxLines: 3, maxBytes: 10_000 },
    );
    expect(injected.cut).toBe(true);
    expect(injected.preferences).toContain('responda em inglês');
    expect(injected.preamble).toContain('- notes/b.md');
    expect(injected.preamble).not.toContain('- notes/a.md');
  });

  it('links the wiki index without loading its content', () => {
    const injected = buildInjectedMemory(
      [{ kind: 'agent', files: new Map([['wiki/index.md', '- [[deploy]]: segredo da página']]) }],
      WIDE,
    );
    expect(injected.cut).toBe(false);
    expect(injected.preamble).toContain('wiki/index.md existe');
    expect(injected.preamble).not.toContain('segredo da página');
  });

  it('reports an empty memory when no scope has content', () => {
    const injected = buildInjectedMemory([{ kind: 'agent', files: new Map() }], WIDE);
    expect(injected.preamble).toBe('Memória carregada no início da run: (vazia)');
    expect(injected.preferences).toBeNull();
  });

  it('moves the instructions to the preferences block, from the most general scope to the most specific', () => {
    const injected = buildInjectedMemory([
      { kind: 'person', files: new Map([['instructions.md', 'responda em inglês']]) },
      { kind: 'org', files: new Map([['instructions.md', 'responda em português']]) },
      { kind: 'agent', files: new Map([['notes/index.md', '- notes/crypto.md']]) },
    ], WIDE);
    expect(injected.preferences?.split('\n\n').slice(1)).toEqual([
      '### Memória da organização\nresponda em português',
      '### Memória da pessoa com este agente\nresponda em inglês',
    ]);
    expect(injected.preferences).toContain('Elas vencem tudo o que vem antes neste prompt');
    expect(injected.preamble).toContain('### Memória do agente — notes/index.md\n- notes/crypto.md');
    expect(injected.preamble).not.toContain('responda em');
  });

  it('skips files with no content', () => {
    const injected = buildInjectedMemory([
      { kind: 'agent', files: new Map([['instructions.md', '   '], ['notes/index.md', 'x']]) },
    ], WIDE);
    expect(injected.preferences).toBeNull();
    expect(injected.preamble).toContain('notes/index.md');
  });
});

describe('expectedVersionFor', () => {
  const startedAt = new Date('2026-11-21T12:00:00.000Z');

  it('expects the version the run read, or absence when the file did not exist', () => {
    const reads = new Map([
      ['notes/a.md', '2026-11-21 11:00:00.123456+00'],
      ['notes/b.md', null],
    ]);
    expect(expectedVersionFor(reads, 'notes/a.md', startedAt)).toEqual({
      kind: 'exact',
      version: '2026-11-21 11:00:00.123456+00',
    });
    expect(expectedVersionFor(reads, 'notes/b.md', startedAt)).toEqual({ kind: 'absent' });
  });

  it('falls back to the start of the run for a file the run never read', () => {
    expect(expectedVersionFor(new Map(), 'notes/c.md', startedAt)).toEqual({ kind: 'notAfter', at: startedAt });
  });
});

describe('versionedWrites', () => {
  it('keeps the last write per path and attaches the expected version', () => {
    const startedAt = new Date('2026-11-21T12:00:00.000Z');
    const writes = versionedWrites(
      [
        { path: 'notes/a.md', content: 'um' },
        { path: 'notes/a.md', content: 'dois' },
      ],
      new Map([['notes/a.md', 'v1']]),
      startedAt,
    );
    expect(writes).toEqual([{ path: 'notes/a.md', content: 'dois', expected: { kind: 'exact', version: 'v1' } }]);
  });
});

describe('sourcesOf', () => {
  it('reads the session items cited in evidence lines and the paths in a frontmatter', () => {
    const note = 'Prefere curto.\nEvidência: itens 3, 7 e 12.\nStatus: confirmado.\n- Outra. Evidência: item 3.';
    expect(sourcesOf(note, 's1')).toEqual([
      { sessionId: 's1', seq: 3 },
      { sessionId: 's1', seq: 7 },
      { sessionId: 's1', seq: 12 },
    ]);
    expect(sourcesOf('---\ntitle: X\nsources: [notes/a.md, "wiki/b.md", http://x]\n---\ncorpo', 's1')).toEqual([
      { path: 'notes/a.md' },
      { path: 'wiki/b.md' },
    ]);
    expect(sourcesOf('---\nsources:\n  - notes/a.md\n  - session:2fb9e231-1fbf-4241-a5c1-9ac2a2d52a58#14\n---\ncorpo', 's1')).toEqual([
      { path: 'notes/a.md' },
      { sessionId: '2fb9e231-1fbf-4241-a5c1-9ac2a2d52a58', seq: 14 },
    ]);
    expect(sourcesOf('sem origem', 's1')).toEqual([]);
  });
});
