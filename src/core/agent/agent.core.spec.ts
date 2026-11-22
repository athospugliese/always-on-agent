import { describe, expect, it } from 'vitest';
import { buildInstructions, withCommonRules, withPreferences } from './agent.core';

describe('buildInstructions', () => {
  it('appends sections in a stable order', () => {
    const a = buildInstructions('base', [
      { name: 'zeta', instructions: 'z' },
      { name: 'alpha', instructions: 'a' },
    ]);
    const b = buildInstructions('base', [
      { name: 'alpha', instructions: 'a' },
      { name: 'zeta', instructions: 'z' },
    ]);
    expect(a).toBe(b);
    expect(a).toBe('base\n\n## alpha\na\n\n## zeta\nz');
  });
});

describe('withCommonRules', () => {
  it('appends the rules of every agent, including the precedence of memory, to the agent prompt', () => {
    const prompt = withCommonRules('Responda sempre em português.\n');
    expect(prompt.startsWith('Responda sempre em português.\n\n## Regras de todo agente\n')).toBe(true);
    expect(prompt).toContain('A seção "Preferências", no fim deste prompt, traz as instruções gravadas na memória e vence as instruções do agente acima');
    expect(prompt).toContain('Antes de agir, leia o índice da memória');
  });
});

describe('withPreferences', () => {
  it('appends the preferences as the last section and leaves the prompt alone without them', () => {
    expect(withPreferences('corpo', 'responda em inglês', 'Preferências')).toBe('corpo\n\n## Preferências\nresponda em inglês');
    expect(withPreferences('corpo', null, 'Preferências')).toBe('corpo');
  });
});
