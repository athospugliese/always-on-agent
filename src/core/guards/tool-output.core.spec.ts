import { describe, expect, it } from 'vitest';
import { MAX_TOOL_OUTPUT_BYTES, truncatedCallIds, truncateText, truncateToolOutputs } from './tool-output.core';

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

describe('truncateText', () => {
  it('keeps text within the limit untouched', () => {
    expect(truncateText('curto', 10)).toBe('curto');
  });

  it('cuts at the byte limit and tells the model to narrow the call', () => {
    const cut = truncateText('a'.repeat(50 * 1024));
    expect(cut.startsWith('a'.repeat(MAX_TOOL_OUTPUT_BYTES))).toBe(true);
    expect(cut).toContain('a tool devolveu 50 KB, acima do limite de 40 KB');
    expect(cut).toContain('filtro ou intervalo mais estreito');
  });

  it('never leaves half of a multibyte character behind', () => {
    const cut = truncateText('é'.repeat(10), 5);
    expect(cut.split('\n\n')[0]).toBe('éé');
    expect(byteLength(cut.split('\n\n')[0] ?? '')).toBeLessThanOrEqual(5);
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
