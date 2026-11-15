import { describe, expect, it } from 'vitest';
import { err, ok } from '../shared/result';
import { buildMemoryPreamble, latestWrites, mergeStaged, planMemoryWrite, validateReadPath } from './memory.core';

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
  it('renders startup files in a fixed order with placeholders', () => {
    const preamble = buildMemoryPreamble(new Map([['notes/index.md', '- notes/crypto.md: preferências']]));
    expect(preamble).toBe(
      'Memória carregada no início da run:\n\n### instructions.md\n(vazio)\n\n### notes/index.md\n- notes/crypto.md: preferências',
    );
  });
});
