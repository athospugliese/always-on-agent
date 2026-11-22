import { describe, expect, it } from 'vitest';
import { BASE_INSTRUCTIONS, COMMON_RULES_TITLE } from './agent.core';
import { z } from 'zod';
import type { ModelAlias, ResolvedAgent } from '../agents/agents.core';
import type { RoutineScope } from '../routines/routine.core';
import { agentIdOf, agentVersionIdOf, conversationIdOf, orgIdOf } from '../shared/ids';
import { err, ok } from '../shared/result';
import { defineTool } from '../tools/define-tool';
import type { ToolClass, ToolDefinition } from '../tools/tool.types';
import { buildAgentSpec, type AgentSpecConfig } from './agent-spec.core';

const plain = (name: string, toolClass: ToolClass, keptInReadOnly = false): ToolDefinition =>
  defineTool({
    name,
    description: `Descrição de ${name}.`,
    instructions: `Instruções de ${name}.`,
    parameters: z.object({}),
    toolClass,
    approval: 'never',
    keptInReadOnly,
    execute: () => ok(name),
  });

const webhookPost = defineTool({
  name: 'webhook_post',
  description: 'Posta num webhook.',
  instructions: 'Instruções de webhook_post.',
  parameters: z.object({ webhook: z.string() }),
  toolClass: 'external',
  approval: 'always',
  config: z.strictObject({ webhooks: z.array(z.string()) }),
  describeWith: (config) => `Posta num webhook. Liberados: ${config.webhooks.join(', ')}.`,
  execute: () => ok('postado'),
});

const catalog: ReadonlyArray<ToolDefinition> = [
  plain('timer_cancel', 'stage'),
  plain('send', 'external', true),
  webhookPost,
  plain('memory_read', 'read'),
  plain('digest_read', 'read'),
];

const agent = (
  toolNames: ReadonlyArray<string>,
  toolConfig: Readonly<Record<string, unknown>> = {},
  model: ModelAlias = 'fast',
): ResolvedAgent => ({
  identity: {
    id: agentIdOf('agent-1'),
    orgId: orgIdOf('org-1'),
    slug: 'ferro',
    displayName: 'Ferrobô',
    avatarUrl: null,
    homeConversationId: conversationIdOf('home-1'),
    status: 'active',
  },
  version: {
    id: agentVersionIdOf('version-1'),
    agentId: agentIdOf('agent-1'),
    version: 1,
    description: 'Agente geral. Chame para lembretes.',
    instructions: 'Você é o Ferrobô.',
    model,
    toolNames,
    toolConfig,
    limits: {},
  },
});

const config: AgentSpecConfig = {
  modelNames: { modelFast: 'gpt-fast', modelStrong: 'gpt-strong' },
  readOnly: false,
  routineScope: null,
  dreaming: false,
  preferences: null,
  defaultLimits: {
    maxTurns: 10,
    maxDurationMs: 120_000,
    perRunUsd: 0.25,
    autoReleases: 2,
    loop: { repeatWarnAt: 3, repeatStopAt: 5, consecutiveErrorStopAt: 8 },
    window: { staleToolResultTurns: 3, toolOutputBytes: 40_960 },
    compaction: { tokens: 24_000, recentItems: 20 },
    injected: { maxLines: 200, maxBytes: 16_384 },
  },
};

const specOf = (resolved: ResolvedAgent, overrides: Partial<AgentSpecConfig> = {}) => {
  const built = buildAgentSpec(resolved, catalog, { ...config, ...overrides });
  if (!built.ok) {
    throw new Error('spec must build');
  }
  return built.value;
};

describe('buildAgentSpec', () => {
  it('assembles the agent prompt, then the rules of every agent, then one section per selected tool, in name order', () => {
    const spec = specOf(agent(['send', 'memory_read']));
    expect(spec.name).toBe('ferro');
    expect(spec.instructions).toBe(
      `Você é o Ferrobô.\n\n## ${COMMON_RULES_TITLE}\n${BASE_INSTRUCTIONS}\n\n## memory_read\nInstruções de memory_read.\n\n## send\nInstruções de send.`,
    );
    expect(spec.tools.map((tool) => tool.name)).toEqual(['memory_read', 'send']);
  });

  it('ends the prompt with the preferences block, after the tool sections', () => {
    const spec = specOf(agent(['send']), { preferences: '### Memória da pessoa com este agente\nResponda em inglês.' });
    expect(spec.instructions).toBe(
      `Você é o Ferrobô.\n\n## ${COMMON_RULES_TITLE}\n${BASE_INSTRUCTIONS}\n\n## send\nInstruções de send.\n\n## Preferências\n### Memória da pessoa com este agente\nResponda em inglês.`,
    );
  });

  it('gives the same prompt and tool order whatever order the agent file lists the tools in', () => {
    const forward = specOf(agent(['memory_read', 'send', 'timer_cancel']));
    const backward = specOf(agent(['timer_cancel', 'send', 'memory_read']));
    expect(backward.instructions).toBe(forward.instructions);
    expect(backward.tools.map((tool) => tool.name)).toEqual(forward.tools.map((tool) => tool.name));
  });

  it('gives the same prompt whatever order the registry holds the tools in', () => {
    const resolved = agent(['send', 'memory_read']);
    const reversed = buildAgentSpec(resolved, [...catalog].reverse(), config);
    expect(reversed.ok && reversed.value.instructions).toBe(specOf(resolved).instructions);
  });

  it('leaves out the sections of the tools the agent did not select', () => {
    const spec = specOf(agent(['send']));
    expect(spec.instructions).not.toContain('## memory_read');
    expect(spec.instructions).not.toContain('## digest_read');
  });

  it('keeps the card out of the prompt of the agent itself', () => {
    expect(specOf(agent(['send'])).instructions).not.toContain('Chame para lembretes');
  });

  it('drops the write tools and their sections in read-only mode, keeping the reply tool', () => {
    const spec = specOf(agent(['send', 'memory_read', 'timer_cancel']), { readOnly: true });
    expect(spec.tools.map((tool) => tool.name)).toEqual(['memory_read', 'send']);
    expect(spec.instructions).not.toContain('## timer_cancel');
  });

  it('resolves the model name from the alias of the version', () => {
    expect(specOf(agent(['send'])).model).toEqual({ alias: 'fast', name: 'gpt-fast' });
    expect(specOf(agent(['send'], {}, 'strong')).model).toEqual({ alias: 'strong', name: 'gpt-strong' });
  });

  it('describes a configured tool with the config of the agent and carries the config', () => {
    const toolConfig = { webhook_post: { webhooks: ['releases'] } };
    const spec = specOf(agent(['send', 'webhook_post'], toolConfig));
    const tool = spec.tools.find((definition) => definition.name === 'webhook_post');
    expect(tool?.description).toBe('Posta num webhook. Liberados: releases.');
    expect(spec.toolConfig).toEqual(toolConfig);
  });

  it('carries the routine scope untouched', () => {
    const routineScope: RoutineScope = { allowedTools: ['send'], allowedDestinations: [] };
    expect(specOf(agent(['send']), { routineScope }).routineScope).toBe(routineScope);
  });

  it('returns the unknown tool names instead of dropping them', () => {
    expect(buildAgentSpec(agent(['send', 'sned']), catalog, config)).toEqual(
      err({ kind: 'unknownTools', toolNames: ['sned'] }),
    );
  });

  it('returns the invalid tool config as an error', () => {
    expect(buildAgentSpec(agent(['send', 'webhook_post'], { webhook_post: { urls: [] } }), catalog, config)).toMatchObject({
      ok: false,
      error: { kind: 'invalidToolConfig', toolName: 'webhook_post' },
    });
  });
});
