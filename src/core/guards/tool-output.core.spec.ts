import { describe, expect, it } from 'vitest';
import {
  MAX_TOOL_OUTPUT_BYTES,
  truncatedCallIds,
  truncateText,
  truncateToolOutputs,
  truncationNotice,
} from './tool-output.core';

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

describe('truncateText', () => {
  it('keeps text within the limit untouched', () => {
    expect(truncateText('curto', 10)).toBe('curto');
    expect(truncateText('a'.repeat(MAX_TOOL_OUTPUT_BYTES))).toBe('a'.repeat(MAX_TOOL_OUTPUT_BYTES));
  });

  it('fits the kept text and the notice inside the byte limit and tells the model to narrow the call', () => {
    const original = 50 * 1024;
    const notice = `\n\n${truncationNotice(original, MAX_TOOL_OUTPUT_BYTES)}`;
    const cut = truncateText('a'.repeat(original));
    expect(byteLength(cut)).toBe(MAX_TOOL_OUTPUT_BYTES);
    expect(cut).toBe(`${'a'.repeat(MAX_TOOL_OUTPUT_BYTES - byteLength(notice))}${notice}`);
    expect(cut).toContain('a tool devolveu 50 KB, acima do limite de 40 KB');
    expect(cut).toContain('filtro ou intervalo mais estreito');
  });

  it('never leaves half of a multibyte character behind', () => {
    for (const limit of [400, 401]) {
      const cut = truncateText('é'.repeat(1000), limit);
      const kept = cut.split('\n\n')[0] ?? '';
      expect(kept).toMatch(/^é+$/u);
      expect(byteLength(cut)).toBeLessThanOrEqual(limit);
      expect(byteLength(cut)).toBeGreaterThanOrEqual(limit - 1);
    }
  });

  it('leaves an already cut text alone, without a second notice', () => {
    for (const text of ['a'.repeat(50 * 1024), 'é'.repeat(30 * 1024), 'a'.repeat(MAX_TOOL_OUTPUT_BYTES + 1)]) {
      const once = truncateText(text);
      expect(once).not.toBe(text);
      expect(truncateText(once)).toBe(once);
      expect(once.split('Resultado cortado')).toHaveLength(2);
    }
  });

  it('keeps only the notice when the limit is smaller than the notice itself', () => {
    expect(truncateText('x'.repeat(20), 10)).toBe(`\n\n${truncationNotice(20, 10)}`);
  });
});

describe('truncateToolOutputs', () => {
  it('cuts string and text outputs of tool results and leaves the rest alone', () => {
    const big = 'x'.repeat(20);
    const items = [
      { role: 'user', content: big },
      { type: 'function_call_result', callId: 'c1', output: big },
      { type: 'function_call_result', callId: 'c2', output: { type: 'text', text: big } },
      { type: 'function_call_result', callId: 'c3', output: 'ok' },
    ];

    const truncated = truncateToolOutputs(items, 10);

    expect(truncated[0]).toBe(items[0]);
    expect(JSON.stringify(truncated[1])).toContain('Resultado cortado');
    expect(JSON.stringify(truncated[2])).toContain('Resultado cortado');
    expect(truncated[3]).toBe(items[3]);
    expect(items[1]).toEqual({ type: 'function_call_result', callId: 'c1', output: big });
  });
});

describe('truncatedCallIds', () => {
  it('names only the results that were actually cut', () => {
    const items = [
      { type: 'function_call_result', callId: 'big', output: 'x'.repeat(20) },
      { type: 'function_call_result', callId: 'small', output: { type: 'text', text: 'ok' } },
    ];
    expect(truncatedCallIds(items, truncateToolOutputs(items, 10))).toEqual(['big']);
  });
});
