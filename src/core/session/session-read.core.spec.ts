import { describe, expect, it } from 'vitest';
import { planSessionRead, renderOutputSlice, renderSessionRange, SESSION_READ_MAX_ITEMS } from './session-read.core';

describe('planSessionRead', () => {
  it('caps a range at the maximum number of items', () => {
    expect(planSessionRead({ from_seq: 5, to_seq: 500, call_id: null, offset: null })).toEqual({
      kind: 'range',
      fromSeq: 5,
      toSeq: 5 + SESSION_READ_MAX_ITEMS - 1,
    });
  });

  it('prefers the call id when both are given', () => {
    expect(planSessionRead({ from_seq: 1, to_seq: 2, call_id: 'c', offset: -3 })).toEqual({ kind: 'output', callId: 'c', offset: 0 });
  });
});

describe('renderOutputSlice', () => {
  it('shows a slice within the byte limit and where to continue', () => {
    const text = renderOutputSlice('c1', 'x'.repeat(100), 10, 30);
    expect(text).toContain('Mostrados os bytes 10 a 40 de 100. Continue com call_id=c1 e offset=40.');
  });

  it('says when there is no such result', () => {
    expect(renderOutputSlice('zz', null, 0)).toBe('Nenhum resultado com call_id zz nesta sessão.');
  });
});

describe('renderSessionRange', () => {
  it('cuts a long range and points to the next position', () => {
    const rows = [1, 2].map((seq) => ({ seq, kind: 'item' as const, item: { role: 'user', content: 'y'.repeat(50) } }));
    expect(renderSessionRange(rows, { fromSeq: 1, toSeq: 2 }, 60)).toContain('continue de from_seq=2');
  });
});
