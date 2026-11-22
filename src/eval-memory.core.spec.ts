import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evalDatabaseUrl, gradeReply, parseSuite, renderReport, summarize, type CaseResult } from './eval-memory.core';

const result = (overrides: Partial<CaseResult>): CaseResult => ({
  id: 'c',
  title: 't',
  mode: 'with',
  reply: '',
  grade: { pass: true, failures: [] },
  readMemory: false,
  survivedSummary: null,
  costUsd: 0,
  ...overrides,
});

describe('memory eval suite', () => {
  it('parses the versioned cases of the repository', () => {
    const suite = parseSuite(readFileSync('evals/memory/cases.json', 'utf8'));
    expect(suite.ok && suite.value.cases.length).toBe(8);
    expect(suite.ok && suite.value.cases.filter((evalCase) => evalCase.compact).length).toBe(2);
  });
});

describe('gradeReply', () => {
  it('needs every all pattern, one any pattern and no none pattern', () => {
    const expected = { all: ['Paris'], any: ['\\bthe\\b', '\\bis\\b'], none: ['\\bé\\b'] };
    expect(gradeReply('The capital is Paris.', expected).pass).toBe(true);
    expect(gradeReply('A capital é Paris.', expected).failures).toEqual(['nenhum de /\\bthe\\b/, /\\bis\\b/', 'apareceu /\\bé\\b/']);
  });
});

describe('evalDatabaseUrl', () => {
  it('always points at a database whose name ends with _test', () => {
    expect(evalDatabaseUrl('postgresql://a:b@localhost:5432/agent')).toEqual({ ok: true, value: 'postgresql://a:b@localhost:5432/agent_test' });
    expect(evalDatabaseUrl('postgresql://a:b@localhost:5432/agent_test')).toEqual({ ok: true, value: 'postgresql://a:b@localhost:5432/agent_test' });
  });
});

describe('summarize', () => {
  it('reports the score per mode, the memory read rate, the gain and the summary survival', () => {
    const results = [
      result({ id: 'a', readMemory: true }),
      result({ id: 'b', survivedSummary: true }),
      result({ id: 'a', mode: 'without', grade: { pass: false, failures: ['x'] } }),
      result({ id: 'b', mode: 'without' }),
    ];
    expect(summarize(results)).toEqual({ passWith: 2, passWithout: 1, total: 2, readRate: '50%', gain: '+50 pontos', survived: '100%' });
    expect(renderReport(results, { model: 'm', suiteVersion: 1, date: '2026-11-21' })).toContain('| a | 1 | 0 (x) | sim | - |');
  });
});
