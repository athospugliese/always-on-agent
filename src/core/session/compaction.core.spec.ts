import { describe, expect, it } from 'vitest';
import {
  compactionSourceId,
  factLine,
  FACTS_INDEX_LINE,
  mergeFacts,
  needsCompaction,
  planCompaction,
  renderTranscript,
  summaryText,
  withIndexLine,
} from './compaction.core';
import type { StoredSessionItem } from './window.core';

type Item = Readonly<Record<string, unknown>>;

const row = (seq: number, item: Item): StoredSessionItem<Item> => ({ seq, kind: 'item', coversThroughSeq: null, item });
const user = (content: string): Item => ({ role: 'user', content });
const call = (callId: string): Item => ({ type: 'function_call', callId, name: 'memory_read', arguments: '{"path":"notes/a.md"}' });
const result = (callId: string): Item => ({ type: 'function_call_result', callId, output: 'conteúdo' });

describe('needsCompaction', () => {
  it('compares the estimated window with the token limit', () => {
    const rows = [row(1, user('x'.repeat(400)))];
    expect(needsCompaction(rows, { tokens: 50, recentItems: 1 })).toBe(true);
    expect(needsCompaction(rows, { tokens: 500, recentItems: 1 })).toBe(false);
  });
});

describe('planCompaction', () => {
  it('covers everything except the recent items', () => {
    const rows = [1, 2, 3, 4, 5].map((seq) => row(seq, user(String(seq))));
    expect(planCompaction(rows, { tokens: 0, recentItems: 2 })).toMatchObject({ firstSeq: 1, coversThroughSeq: 3 });
  });

  it('never splits a tool call from its result', () => {
    const rows = [row(1, user('a')), row(2, call('c')), row(3, result('c')), row(4, user('b'))];
    expect(planCompaction(rows, { tokens: 0, recentItems: 2 })?.coversThroughSeq).toBe(1);
  });

  it('starts after the last summary and keeps it as the previous one', () => {
    const rows = [
      row(1, user('a')),
      { seq: 2, kind: 'summary' as const, coversThroughSeq: 1, item: user('resumo velho') },
      row(3, user('b')),
      row(4, user('c')),
    ];
    const plan = planCompaction(rows, { tokens: 0, recentItems: 1 });
    expect(plan).toMatchObject({ firstSeq: 3, coversThroughSeq: 3, previousSummary: user('resumo velho') });
    expect(plan === null ? '' : renderTranscript(plan)).toContain('Resumo anterior:\nresumo velho');
  });

  it('has nothing to do when only recent items are open', () => {
    expect(planCompaction([row(1, user('a'))], { tokens: 0, recentItems: 5 })).toBeNull();
  });
});

describe('renderTranscript', () => {
  it('numbers each item with its seq so the summary can cite it', () => {
    const plan = planCompaction([row(7, user('menos crypto')), row(8, call('c')), row(9, result('c')), row(10, user('ok'))], {
      tokens: 0,
      recentItems: 1,
    });
    const text = plan === null ? '' : renderTranscript(plan);
    expect(text).toContain('[7] user: menos crypto');
    expect(text).toContain('[8] tool memory_read({"path":"notes/a.md"})');
    expect(text).toContain('[9] resultado: conteúdo');
  });
});

describe('summary and facts', () => {
  it('writes the origin into the summary item', () => {
    expect(summaryText('- decidiu X [3]', 1, 40)).toContain('Origem: itens 1–40');
  });

  it('adds only new fact lines, with evidence and status', () => {
    const fact = { rule: 'Prefere menos crypto.', evidence: [7], confirmed: true };
    expect(factLine(fact)).toBe('- Prefere menos crypto. Evidência: itens 7. Status: confirmado.');
    const first = mergeFacts(null, [fact]);
    expect(first).toBe(`# Fatos salvos pela compactação\n${factLine(fact)}`);
    expect(mergeFacts(first, [fact])).toBeNull();
  });

  it('adds the facts note to the index once', () => {
    expect(withIndexLine(null, FACTS_INDEX_LINE)).toBe(FACTS_INDEX_LINE);
    expect(withIndexLine(FACTS_INDEX_LINE, FACTS_INDEX_LINE)).toBeNull();
  });

  it('builds a dedupe id per session and last item', () => {
    expect(compactionSourceId('s1', 40)).toBe('compact:s1:40');
  });
});
