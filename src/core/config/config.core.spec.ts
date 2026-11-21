import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.core';

describe('parseConfig', () => {
  it('applies defaults', () => {
    const result = parseConfig({});
    expect(result.ok && result.value.modelFast).toBe('gpt-6-luna');
    expect(result.ok && result.value.runMaxAttempts).toBe(3);
  });

  it('rejects a model without a price', () => {
    const result = parseConfig({ OPENAI_MODEL_STRONG: 'gpt-unpriced' });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.issues).toEqual(['OPENAI_MODEL_STRONG: model gpt-unpriced has no price in MODEL_PRICES']);
  });

  it('coerces numbers from strings', () => {
    const result = parseConfig({ AGENT_MAX_TURNS: '4' });
    expect(result.ok && result.value.agentMaxTurns).toBe(4);
  });

  it('parses the default reply target', () => {
    const result = parseConfig({ DEFAULT_REPLY_TARGET: 'discord:owner' });
    expect(result.ok && result.value.defaultReplyTo).toEqual({ channel: 'discord', address: 'owner' });
    expect(parseConfig({}).ok && parseConfig({ DEFAULT_REPLY_TARGET: 'bad' }).ok).toBe(false);
  });

  it('reports invalid values', () => {
    const result = parseConfig({ PORT: 'abc' });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.issues[0]).toContain('PORT');
  });
});
