import { describe, expect, it } from 'vitest';
import { agentIdOf, conversationIdOf, orgIdOf } from '../shared/ids';
import { err, ok } from '../shared/result';
import { AgentDirectory } from './agent.directory';
import type { AgentRepository } from './agent.repository';
import type { AgentCard, AgentIdentity } from './agents.core';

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

const directoryOver = (repository: Partial<AgentRepository>): AgentDirectory =>
  new AgentDirectory(repository as AgentRepository);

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
});
