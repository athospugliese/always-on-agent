import { describe, expect, it } from 'vitest';
import {
  definitionMatchesVersion,
  parseAgentDefinition,
  serializeAgentDefinition,
  validateToolNames,
} from './agent-definition.core';

const raw = [
  '---',
  'slug: ferro',
  'display_name: Ferrobô',
  'avatar_url: null',
  'model: fast',
  'tools:',
  '  - send',
  '  - memory_write',
  'tool_config:',
  '  webhook_post:',
  '    allowed:',
  '      - releases',
  '---',
  '',
  'Você é o Ferrobô.',
  'Responda curto.',
  '',
].join('\n');

describe('parseAgentDefinition', () => {
  it('reads the frontmatter as metadata and the body as the instructions', () => {
    const parsed = parseAgentDefinition(raw);
    expect(parsed.ok && parsed.value).toEqual({
      slug: 'ferro',
      displayName: 'Ferrobô',
      avatarUrl: null,
      model: 'fast',
      toolNames: ['send', 'memory_write'],
      toolConfig: { webhook_post: { allowed: ['releases'] } },
      instructions: 'Você é o Ferrobô.\nResponda curto.',
    });
  });

  it('rejects a file without frontmatter', () => {
    expect(parseAgentDefinition('só texto')).toEqual({ ok: false, error: { kind: 'noFrontmatter' } });
  });

  it('rejects an empty body, because the agent would have no instructions', () => {
    const empty = raw.replace('Você é o Ferrobô.\nResponda curto.\n', '');
    expect(parseAgentDefinition(empty)).toEqual({ ok: false, error: { kind: 'emptyInstructions' } });
  });

  it('rejects a model outside the two tiers', () => {
    const parsed = parseAgentDefinition(raw.replace('model: fast', 'model: gpt-6-luna'));
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.error.kind).toBe('invalidFields');
  });

  it('rejects tools the registry does not know', () => {
    const parsed = parseAgentDefinition(raw);
    expect(parsed.ok && validateToolNames(parsed.value, ['send'])).toEqual({
      ok: false,
      error: { kind: 'unknownTools', toolNames: ['memory_write'] },
    });
  });
});

describe('serializeAgentDefinition', () => {
  it('round trips a definition', () => {
    const parsed = parseAgentDefinition(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const again = parseAgentDefinition(serializeAgentDefinition(parsed.value));
    expect(again.ok && again.value).toEqual(parsed.value);
  });
});

describe('definitionMatchesVersion', () => {
  it('detects a changed prompt, model, tool list or tool config', () => {
    const parsed = parseAgentDefinition(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const version = {
      instructions: parsed.value.instructions,
      model: parsed.value.model,
      toolNames: [...parsed.value.toolNames],
      toolConfig: parsed.value.toolConfig,
    };
    expect(definitionMatchesVersion(parsed.value, version)).toBe(true);
    expect(definitionMatchesVersion(parsed.value, { ...version, model: 'strong' })).toBe(false);
    expect(definitionMatchesVersion(parsed.value, { ...version, instructions: 'outro' })).toBe(false);
    expect(definitionMatchesVersion(parsed.value, { ...version, toolNames: ['send'] })).toBe(false);
    expect(definitionMatchesVersion(parsed.value, { ...version, toolConfig: {} })).toBe(false);
  });
});
