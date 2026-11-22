import { describe, expect, it } from 'vitest';
import { parseLatencyRequest, renderLatency } from './latency.core';

describe('parseLatencyRequest', () => {
  it('reads the agent and the window, with seven days by default', () => {
    expect(parseLatencyRequest(['node', 'x'])).toEqual({ ok: true, value: { slug: null, days: 7 } });
    expect(parseLatencyRequest(['node', 'x', '--agent=ferro', '--days=30'])).toEqual({ ok: true, value: { slug: 'ferro', days: 30 } });
    expect(parseLatencyRequest(['node', 'x', '--days=0']).ok).toBe(false);
    expect(parseLatencyRequest(['node', 'x', '--foo']).ok).toBe(false);
  });
});

describe('renderLatency', () => {
  it('prints p50 and p95 per agent in seconds', () => {
    const text = renderLatency([{ slug: 'ferro', runs: 12, p50Ms: 2400, p95Ms: 9100 }], 7);
    expect(text).toContain('agente  runs  p50    p95');
    expect(text).toContain('ferro   12    2.4 s  9.1 s');
  });

  it('says when no run sent a reply', () => {
    expect(renderLatency([], 7)).toBe('Nenhuma run com resposta enviada nos últimos 7 dias.');
  });
});
