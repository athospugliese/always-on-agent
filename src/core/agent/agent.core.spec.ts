import { describe, expect, it } from 'vitest';
import { buildInstructions } from './agent.core';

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
