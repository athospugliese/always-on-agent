import { describe, expect, it } from 'vitest';
import {
  estimateTokens,
  shapeWindow,
  sliceFromSummary,
  staleResultNotice,
  type StoredSessionItem,
} from './window.core';

type Item = Readonly<Record<string, unknown>>;

const user = (content: string): Item => ({ role: 'user', content });
const call = (callId: string): Item => ({ type: 'function_call', callId, name: 'memory_read', arguments: '{}' });
const result = (callId: string, output: unknown): Item => ({ type: 'function_call_result', callId, name: 'memory_read', output });
const assistant = (text: string): Item => ({ role: 'assistant', content: [{ type: 'output_text', text }] });

const row = (seq: number, item: Item): StoredSessionItem<Item> => ({ seq, kind: 'item', coversThroughSeq: null, item });
const summary = (seq: number, coversThroughSeq: number): StoredSessionItem<Item> => ({
  seq,
  kind: 'summary',
  coversThroughSeq,
  item: user('resumo'),
});

describe('sliceFromSummary', () => {
  it('returns every item when the session has no summary', () => {
    expect(sliceFromSummary([row(1, user('a')), row(2, user('b'))])).toEqual([user('a'), user('b')]);
  });

  it('starts at the last summary and keeps only the items after what it covers', () => {
    const rows = [row(1, user('a')), row(2, user('b')), summary(3, 1), row(4, user('c'))];
    expect(sliceFromSummary(rows)).toEqual([user('resumo'), user('b'), user('c')]);
  });

  it('drops a tool call or result whose pair was covered by the summary', () => {
    const rows = [row(1, call('c1')), row(2, result('c1', 'x')), row(3, call('c2')), summary(5, 3), row(4, result('c2', 'y'))];
    expect(sliceFromSummary(rows)).toEqual([user('resumo')]);
  });
});

describe('shapeWindow', () => {
  const limits = { staleToolResultTurns: 1, toolOutputBytes: 400 };

  it('turns a tool result older than the limit into a marker with its call id', () => {
    const items = [user('oi'), call('c1'), result('c1', 'velho'), assistant('ok'), user('de novo'), call('c2'), result('c2', 'novo')];
    const shaped = shapeWindow(items, limits);
    expect(shaped[2]).toEqual(result('c1', staleResultNotice('c1')));
    expect(shaped[6]).toEqual(result('c2', 'novo'));
  });

  it('keeps old results produced by the run in progress, so the loop guard still sees repeats', () => {
    const items = [user('oi'), call('c1'), result('c1', 'velho'), assistant('ok'), user('de novo'), call('c2'), result('c2', 'novo')];
    expect(shapeWindow(items, limits, 1)).toEqual(items);
  });

  it('cuts a large result in the window and says where to read the rest', () => {
    const big = 'x'.repeat(1000);
    const [, shaped] = shapeWindow([call('c1'), result('c1', { type: 'text', text: big })], limits);
    const text = (shaped?.output as { text: string }).text;
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(400);
    expect(text).toContain('session_read com call_id=c1 e offset=');
    expect(text).toContain('de 1000 bytes');
  });

  it('leaves everything else untouched', () => {
    const items = [user('oi'), call('c1'), result('c1', 'curto')];
    expect(shapeWindow(items, limits)).toEqual(items);
  });
});

describe('estimateTokens', () => {
  it('counts about one token per four characters of the serialized items', () => {
    expect(estimateTokens([{ a: 'x'.repeat(30) }])).toBe(10);
  });
});
