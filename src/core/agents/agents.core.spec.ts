import { describe, expect, it } from 'vitest';
import { homeScopeFor, mentionsAgent, parseModelAlias, routeToAgent, scopeForAgent, type AgentIdentity } from './agents.core';
import { agentIdOf, conversationIdOf, orgIdOf, personIdOf } from '../shared/ids';

const agent = (slug: string, displayName: string, status: AgentIdentity['status'] = 'active'): AgentIdentity => ({
  id: agentIdOf(`id-${slug}`),
  orgId: orgIdOf('org-1'),
  slug,
  displayName,
  avatarUrl: null,
  homeConversationId: conversationIdOf(`home-${slug}`),
  status,
});

const ferro = agent('ferro', 'Ferrobô');
const arquivista = agent('arquivista', 'Arquivista');

describe('mentionsAgent', () => {
  it('matches the slug or the display name as a whole word', () => {
    expect(mentionsAgent('ferro, resume isso', 'ferro', 'Ferrobô')).toBe(true);
    expect(mentionsAgent('pergunta pro Arquivista', 'arquivista', 'Arquivista')).toBe(true);
    expect(mentionsAgent('ferrovia nova', 'ferro', 'Ferrobô')).toBe(false);
  });
});

describe('routeToAgent', () => {
  it('prefers the agent named in the text', () => {
    expect(routeToAgent('arquivista, anota isso', [ferro, arquivista], 'ferro')).toEqual({
      kind: 'agent',
      agent: arquivista,
      reason: 'mentioned',
    });
  });

  it('falls back to the default agent of the channel', () => {
    expect(routeToAgent('bom dia', [ferro, arquivista], 'ferro')).toEqual({
      kind: 'agent',
      agent: ferro,
      reason: 'channelDefault',
    });
  });

  it('ignores the message when no enabled agent can take it', () => {
    expect(routeToAgent('bom dia', [agent('ferro', 'Ferrobô', 'disabled')], 'ferro')).toEqual({
      kind: 'ignore',
      reason: 'noAgent',
    });
    expect(routeToAgent('bom dia', [], 'ferro')).toEqual({ kind: 'ignore', reason: 'noAgent' });
  });

  it('never routes to a disabled agent, even when named', () => {
    const disabled = agent('arquivista', 'Arquivista', 'disabled');
    expect(routeToAgent('arquivista, anota', [ferro, disabled], 'ferro').kind).toBe('agent');
    expect(routeToAgent('arquivista, anota', [ferro, disabled], 'ferro')).toMatchObject({ agent: ferro });
  });
});

describe('scopes', () => {
  it('builds the event scope from the agent, the conversation and the person', () => {
    expect(scopeForAgent(ferro, conversationIdOf('conv-1'), personIdOf('person-1'))).toEqual({
      orgId: 'org-1',
      agentId: 'id-ferro',
      conversationId: 'conv-1',
      personId: 'person-1',
    });
  });

  it('runs agent routines in the home conversation, with no person', () => {
    expect(homeScopeFor(ferro)).toEqual({
      orgId: 'org-1',
      agentId: 'id-ferro',
      conversationId: 'home-ferro',
      personId: null,
    });
  });
});

describe('parseModelAlias', () => {
  it('accepts the two tiers and rejects anything else', () => {
    expect(parseModelAlias('fast')).toEqual({ ok: true, value: 'fast' });
    expect(parseModelAlias('strong')).toEqual({ ok: true, value: 'strong' });
    expect(parseModelAlias('gpt-6-luna').ok).toBe(false);
  });
});
