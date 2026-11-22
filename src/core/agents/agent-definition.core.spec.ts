import { describe, expect, it } from 'vitest';
import { agentIdOf, agentVersionIdOf, conversationIdOf, orgIdOf } from '../shared/ids';
import { err } from '../shared/result';
import {
  definitionMatchesVersion,
  parseAgentDefinition,
  planAgentImport,
  serializeAgentDefinition,
  slugsWithoutFile,
  stableJson,
  type AgentDefinition,
  type AgentImportSubject,
} from './agent-definition.core';
import type { AgentStatus } from './agents.core';

const raw = [
  '---',
  'slug: ferro',
  'display_name: Ferrobô',
  'avatar_url: null',
  'description: Agente geral. Chame para lembretes e avisos.',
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
      description: 'Agente geral. Chame para lembretes e avisos.',
      model: 'fast',
      toolNames: ['send', 'memory_write'],
      toolConfig: { webhook_post: { allowed: ['releases'] } },
      limits: {},
      instructions: 'Você é o Ferrobô.\nResponda curto.',
    });
  });

  it('reads optional limits and refuses an unknown limit', () => {
    const withLimits = raw.replace('model: fast', 'model: fast\nlimits:\n  max_turns: 4\n  compaction_tokens: 8000');
    expect(parseAgentDefinition(withLimits)).toMatchObject({ ok: true, value: { limits: { max_turns: 4, compaction_tokens: 8000 } } });
    const unknown = raw.replace('model: fast', 'model: fast\nlimits:\n  max_tokens: 4');
    expect(parseAgentDefinition(unknown)).toMatchObject({ ok: false, error: { kind: 'invalidFields' } });
  });

  it('requires a one-line card of at most 400 characters', () => {
    const withCard = (line: string) => raw.replace('description: Agente geral. Chame para lembretes e avisos.', line);
    const missing = parseAgentDefinition(raw.replace('description: Agente geral. Chame para lembretes e avisos.\n', ''));
    expect(missing).toMatchObject({ ok: false, error: { kind: 'invalidFields' } });
    expect(!missing.ok && missing.error.kind === 'invalidFields' && missing.error.issues.join(' ')).toContain('description');
    expect(parseAgentDefinition(withCard('description: "   "')).ok).toBe(false);
    expect(parseAgentDefinition(withCard(`description: ${'a'.repeat(401)}`)).ok).toBe(false);
    expect(parseAgentDefinition(withCard('description: "uma linha\\noutra linha"')).ok).toBe(false);
    expect(parseAgentDefinition(withCard(`description: ${'a'.repeat(400)}`)).ok).toBe(true);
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
  it('detects a changed card, prompt, model, tool list or tool config', () => {
    const parsed = parseAgentDefinition(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const version = {
      description: parsed.value.description,
      instructions: parsed.value.instructions,
      model: parsed.value.model,
      toolNames: [...parsed.value.toolNames],
      toolConfig: parsed.value.toolConfig,
      limits: {},
    };
    expect(definitionMatchesVersion(parsed.value, version)).toBe(true);
    expect(definitionMatchesVersion(parsed.value, { ...version, description: 'outra ficha' })).toBe(false);
    expect(definitionMatchesVersion(parsed.value, { ...version, model: 'strong' })).toBe(false);
    expect(definitionMatchesVersion(parsed.value, { ...version, instructions: 'outro' })).toBe(false);
    expect(definitionMatchesVersion(parsed.value, { ...version, toolNames: ['send'] })).toBe(false);
    expect(definitionMatchesVersion(parsed.value, { ...version, toolNames: [...version.toolNames].reverse() })).toBe(true);
    expect(definitionMatchesVersion(parsed.value, { ...version, toolConfig: {} })).toBe(false);
  });
});

describe('stableJson', () => {
  it('ignores the order of the keys at any depth and keeps the order of arrays', () => {
    expect(stableJson({ b: 1, a: { d: [2, 1], c: null } })).toBe(stableJson({ a: { c: null, d: [2, 1] }, b: 1 }));
    expect(stableJson({ a: [1, 2] })).not.toBe(stableJson({ a: [2, 1] }));
  });

  it('makes a tool config match whatever order the database returns the keys in', () => {
    const parsed = parseAgentDefinition(raw);
    if (!parsed.ok) {
      throw new Error('fixture must parse');
    }
    const definition = { ...parsed.value, toolConfig: { webhook_post: { webhooks: ['a'] }, send: { limit: 1 } } };
    const stored = { ...definition, toolConfig: { send: { limit: 1 }, webhook_post: { webhooks: ['a'] } } };
    expect(definitionMatchesVersion(definition, stored)).toBe(true);
  });
});

describe('planAgentImport', () => {
  const orgId = orgIdOf('org-1');
  const ids = {
    agentId: agentIdOf('new-agent'),
    versionId: agentVersionIdOf('new-version'),
    homeConversationId: conversationIdOf('new-home'),
  };
  const definitionOf = (): AgentDefinition => {
    const parsed = parseAgentDefinition(raw);
    if (!parsed.ok) {
      throw new Error('fixture must parse');
    }
    return parsed.value;
  };
  const definition = definitionOf();
  const subject = (overrides: Partial<AgentDefinition> = {}, status: AgentStatus = 'active'): AgentImportSubject => {
    const stored = { ...definition, ...overrides };
    return {
      identity: {
        id: agentIdOf('agent-1'),
        orgId,
        slug: stored.slug,
        displayName: stored.displayName,
        avatarUrl: stored.avatarUrl,
        homeConversationId: conversationIdOf('home-1'),
        status,
      },
      activeVersion: {
        id: agentVersionIdOf('version-3'),
        agentId: agentIdOf('agent-1'),
        version: 3,
        description: stored.description,
        instructions: stored.instructions,
        model: stored.model,
        toolNames: stored.toolNames,
        toolConfig: stored.toolConfig,
        limits: {},
      },
      latestVersionNumber: 5,
    };
  };

  it('creates the agent with version 1 and the given ids when the slug is new', () => {
    expect(planAgentImport(definition, orgId, null, ids)).toEqual({
      ok: true,
      value: {
        kind: 'create',
        versionId: ids.versionId,
        version: 1,
        agent: {
          id: ids.agentId,
          orgId,
          slug: 'ferro',
          displayName: 'Ferrobô',
          avatarUrl: null,
          homeConversationId: ids.homeConversationId,
          version: {
            description: definition.description,
            instructions: definition.instructions,
            model: 'fast',
            toolNames: definition.toolNames,
            toolConfig: definition.toolConfig,
            limits: definition.limits,
          },
        },
      },
    });
  });

  it('changes nothing when the file matches the active version and the identity', () => {
    expect(planAgentImport(definition, orgId, subject(), ids)).toEqual({ ok: true, value: { kind: 'unchanged', version: 3 } });
  });

  it('numbers the new version after the latest one, not after the active one', () => {
    const planned = planAgentImport(definition, orgId, subject({ instructions: 'prompt antigo' }), ids);
    expect(planned).toMatchObject({
      ok: true,
      value: { kind: 'newVersion', agentId: 'agent-1', versionId: ids.versionId, version: 6 },
    });
  });

  it('creates a version when only the card changed', () => {
    expect(planAgentImport(definition, orgId, subject({ description: 'ficha antiga' }), ids)).toMatchObject({
      value: { kind: 'newVersion', definition: { description: definition.description } },
    });
  });

  it('creates a version when the agent has no active one', () => {
    const planned = planAgentImport(definition, orgId, { ...subject(), activeVersion: null }, ids);
    expect(planned).toMatchObject({ value: { kind: 'newVersion', version: 6 } });
  });

  it('updates the identity without a new version when only the name or the avatar changed', () => {
    expect(planAgentImport(definition, orgId, subject({ displayName: 'Ferro' }), ids)).toEqual({
      ok: true,
      value: {
        kind: 'updateIdentity',
        agentId: agentIdOf('agent-1'),
        version: 3,
        appearance: { displayName: 'Ferrobô', avatarUrl: null },
      },
    });
  });

  it('imports a disabled agent and refuses an archived one', () => {
    expect(planAgentImport(definition, orgId, subject({}, 'disabled'), ids)).toMatchObject({ value: { kind: 'unchanged' } });
    expect(planAgentImport(definition, orgId, subject({}, 'archived'), ids)).toEqual(
      err({ kind: 'agentArchived', slug: 'ferro' }),
    );
  });
});

describe('slugsWithoutFile', () => {
  it('lists the catalog agents that no file declared', () => {
    expect(slugsWithoutFile(['arquivista', 'ferro', 'velho'], ['ferro', 'arquivista'])).toEqual(['velho']);
    expect(slugsWithoutFile(['ferro'], ['ferro'])).toEqual([]);
  });
});
