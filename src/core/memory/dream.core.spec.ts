import { describe, expect, it } from 'vitest';
import { agentIdOf } from '../shared/ids';
import {
  buildDreamBlock,
  DREAM_RULES,
  dreamConversationOf,
  isDreamTool,
  isDreamWritablePath,
  lintWiki,
  PROPOSALS_PATH,
  wikiTooLarge,
  type DreamInput,
} from './dream.core';

const at = new Date('2026-11-21T03:00:00.000Z');

const input = (overrides: Partial<DreamInput> = {}): DreamInput => ({
  since: at,
  wiki: new Map(),
  notes: [],
  summaryBytes: 0,
  sessions: [],
  maxWikiRatio: 0.5,
  ...overrides,
});

describe('lintWiki', () => {
  it('finds links to missing pages and pages nobody links to', () => {
    const wiki = new Map([
      ['wiki/index.md', '- [[deploy]]: como sobe'],
      ['wiki/deploy.md', 'Ver [[rollback]] e [[deploy]].'],
      ['wiki/solta.md', 'ninguém aponta para cá'],
      ['notes/x.md', '[[ignorada]]'],
    ]);
    expect(lintWiki(wiki)).toEqual({
      broken: [{ from: 'wiki/deploy.md', to: 'wiki/rollback.md' }],
      orphans: ['wiki/solta.md'],
    });
  });
});

describe('wikiTooLarge', () => {
  it('compares the wiki with a fraction of the notes and summaries', () => {
    const wiki = new Map([['wiki/a.md', 'x'.repeat(60)]]);
    const notes = [{ path: 'notes/a.md', bytes: 100, updatedAt: at }];
    expect(wikiTooLarge(input({ wiki, notes }))).toBe(true);
    expect(wikiTooLarge(input({ wiki, notes, summaryBytes: 100 }))).toBe(false);
  });
});

describe('buildDreamBlock', () => {
  it('lists the changed notes, the sessions with new items, the lint tasks and the size order', () => {
    const block = buildDreamBlock(
      input({
        wiki: new Map([['wiki/deploy.md', '[[nada]] '.repeat(20)]]),
        notes: [
          { path: 'notes/velha.md', bytes: 10, updatedAt: new Date('2026-11-20T00:00:00.000Z') },
          { path: 'notes/nova.md', bytes: 10, updatedAt: new Date('2026-11-21T10:00:00.000Z') },
        ],
        sessions: [{ sessionId: 's-1', items: 4, lastAt: new Date('2026-11-21T09:00:00.000Z') }],
      }),
    );
    expect(block).toContain('Notas mudadas (1): notes/nova.md.');
    expect(block).toContain('s-1 (4 itens');
    expect(block).toContain('wiki/deploy.md aponta para wiki/nada.md');
    expect(block).toContain('não crie páginas novas');
    expect(block).toContain('Nunca toque em instructions.md, notes/index.md nem profile.md.');
  });
});

describe('dreaming boundaries', () => {
  it('writes only wiki pages and notes outside the injected context', () => {
    expect(isDreamWritablePath('wiki/deploy.md')).toBe(true);
    expect(isDreamWritablePath('notes/deploy.md')).toBe(true);
    expect(isDreamWritablePath('notes/index.md')).toBe(false);
    expect(isDreamWritablePath('instructions.md')).toBe(false);
    expect(isDreamWritablePath('profile.md')).toBe(false);
  });

  it('keeps only read tools and the memory tools of the pass', () => {
    expect(isDreamTool('send', 'external')).toBe(false);
    expect(isDreamTool('timer_followup', 'stage')).toBe(false);
    expect(isDreamTool('timer_list', 'read')).toBe(true);
    expect(isDreamTool('memory_write', 'stage')).toBe(true);
  });

  it('gives each agent its own dreaming conversation', () => {
    const one = dreamConversationOf(agentIdOf('00000000-0000-4000-8000-000000000001'));
    expect(one).toBe(dreamConversationOf(agentIdOf('00000000-0000-4000-8000-000000000001')));
    expect(one).not.toBe(dreamConversationOf(agentIdOf('00000000-0000-4000-8000-000000000002')));
  });
});

describe('DREAM_RULES', () => {
  it('turns unsaved person preferences into unconfirmed proposals, never into instructions', () => {
    expect(DREAM_RULES).toContain(`acrescente em ${PROPOSALS_PATH}`);
    expect(DREAM_RULES).toContain('Status: não confirmado');
    expect(DREAM_RULES).toContain('Nunca toque em instructions.md');
  });
});
