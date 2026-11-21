import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { agentIdOf, agentVersionIdOf, conversationIdOf, orgIdOf } from '../shared/ids';
import { err, ok } from '../shared/result';
import { AgentDirectory } from './agent.directory';
import type { AgentRepository } from './agent.repository';
import { defineTool } from '../tools/define-tool';
import { ToolRegistry } from '../tools/tool.registry';
import type { AgentCard, AgentIdentity, ResolvedAgent } from './agents.core';
import { agentBehind, describeAgentLookupError } from './agents.errors';

const orgId = orgIdOf('org-1');

const identity: AgentIdentity = {
  id: agentIdOf('agent-1'),
  orgId,
  slug: 'ferro',
  displayName: 'Ferrobô',
  avatarUrl: null,
  homeConversationId: conversationIdOf('home-1'),
  status: 'archived',
};

const card: AgentCard = { id: identity.id, orgId, slug: 'ferro', displayName: 'Ferrobô', description: 'Agente geral.' };

const sendTool = defineTool({
  name: 'send',
  description: 'Envia.',
  instructions: 'Use para responder.',
  parameters: z.object({ text: z.string() }),
  toolClass: 'external',
  approval: 'never',
  execute: () => ok('enviado'),
});

const registry = new ToolRegistry();
registry.register(sendTool);

const directoryOver = (repository: Partial<AgentRepository>): AgentDirectory =>
  new AgentDirectory(repository as AgentRepository, registry);

const resolvedWith = (
  toolNames: ReadonlyArray<string>,
  toolConfig: Readonly<Record<string, unknown>> = {},
): ResolvedAgent => ({
  identity: { ...identity, status: 'active' },
  version: {
    id: agentVersionIdOf('version-2'),
    agentId: identity.id,
    version: 2,
    description: 'Agente geral.',
    instructions: 'Responda curto.',
    model: 'fast',
    toolNames,
    toolConfig,
    limits: {},
  },
});

describe('AgentDirectory', () => {
  it('finds an agent by slug in any status', async () => {
    const directory = directoryOver({ findBySlug: () => Promise.resolve(identity) });
    expect(await directory.findBySlug(orgId, 'ferro')).toEqual(ok(identity));
  });

  it('returns slugNotFound as a value when no agent has the slug', async () => {
    const directory = directoryOver({ findBySlug: () => Promise.resolve(null) });
    expect(await directory.findBySlug(orgId, 'ghost')).toEqual(err({ kind: 'slugNotFound', slug: 'ghost' }));
  });

  it('lists the cards of the active agents', async () => {
    const directory = directoryOver({ listCards: () => Promise.resolve([card]) });
    expect(await directory.listActive(orgId)).toEqual([card]);
  });

  it('resolves an agent whose tools are all registered', async () => {
    const resolved = resolvedWith(['send']);
    const directory = directoryOver({ resolve: () => Promise.resolve(ok(resolved)) });
    expect(await directory.resolve(identity.id)).toEqual(ok(resolved));
  });

  it('refuses the active version that names a tool gone from the code, and says which', async () => {
    const resolved = resolvedWith(['send', 'digest_read']);
    const directory = directoryOver({ resolve: () => Promise.resolve(ok(resolved)) });
    const lookup = await directory.resolve(identity.id);
    expect(lookup).toEqual(err({ kind: 'unknownTools', slug: 'ferro', toolNames: ['digest_read'], resolved }));
    expect(!lookup.ok && describeAgentLookupError(lookup.error)).toBe(
      'A versão 2 do agente ferro não pode rodar. Tools que não existem no registry: digest_read',
    );
    expect(agentBehind(lookup)).toBe(resolved);
  });

  it('refuses a pinned version whose tool config is invalid', async () => {
    const resolved = resolvedWith(['send'], { send: { limit: 1 } });
    const directory = directoryOver({ resolveVersion: () => Promise.resolve(ok(resolved)) });
    expect(await directory.resolveVersion(identity.id, resolved.version.id)).toMatchObject({
      ok: false,
      error: { kind: 'invalidToolConfig', slug: 'ferro', toolName: 'send' },
    });
  });

  it('passes a lookup error through and has no agent behind it', async () => {
    const failure = err({ kind: 'agentArchived' as const, slug: 'ferro' });
    const directory = directoryOver({ resolve: () => Promise.resolve(failure) });
    expect(await directory.resolve(identity.id)).toEqual(failure);
    expect(agentBehind(failure)).toBeNull();
  });
});
