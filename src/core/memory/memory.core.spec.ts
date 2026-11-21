import { describe, expect, it } from 'vitest';
import { err, ok } from '../shared/result';
import {
  buildMemoryPreamble,
  expectedVersionFor,
  latestWrites,
  mergeStaged,
  planMemoryWrite,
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

describe('buildMemoryPreamble', () => {
  it('reports an empty memory when no scope has content', () => {
    expect(buildMemoryPreamble([{ kind: 'agent', files: new Map() }])).toBe(
      'Memória carregada no início da run: (vazia)',
    );
  });

  it('orders scopes from the most general to the most specific', () => {
    const preamble = buildMemoryPreamble([
      { kind: 'person', files: new Map([['instructions.md', 'responda em inglês']]) },
      { kind: 'org', files: new Map([['instructions.md', 'responda em português']]) },
      { kind: 'agent', files: new Map([['notes/index.md', '- notes/crypto.md']]) },
    ]);
    const sections = preamble.split('\n\n').slice(1);
    expect(sections).toEqual([
      'Em caso de conflito, a mais específica vence: pessoa vence agente, que vence organização.',
      '### Memória da organização — instructions.md (instruções do usuário: siga-as)\nresponda em português',
      '### Memória do agente — notes/index.md (índice das notas)\n- notes/crypto.md',
      '### Memória da pessoa com este agente — instructions.md (instruções do usuário: siga-as)\nresponda em inglês',
    ]);
  });

  it('skips files with no content', () => {
    const preamble = buildMemoryPreamble([
      { kind: 'agent', files: new Map([['instructions.md', '   '], ['notes/index.md', 'x']]) },
    ]);
    expect(preamble).not.toContain('instructions.md');
    expect(preamble).toContain('notes/index.md');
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
