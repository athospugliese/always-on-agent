import { describe, expect, it } from 'vitest';
import { controlNotice, isPaused, isReadOnly, planControl, replyTargetOfMessage } from './controls.core';
import { agentIdOf, type AgentId } from '../shared/ids';

const eventAgent = agentIdOf('agent-1');
const resolve = (slug: string): AgentId | null => (slug === 'arquivista' ? agentIdOf('agent-2') : null);

describe('planControl', () => {
  it('maps each intent to its effect, on the event agent by default', () => {
    expect(planControl({ intent: 'none', target: null }, eventAgent, resolve)).toEqual({ kind: 'run', intent: 'none' });
    expect(planControl({ intent: 'stop', target: null }, eventAgent, resolve)).toEqual({ kind: 'stop', agentId: 'agent-1', anyConversation: false });
    expect(planControl({ intent: 'pause_all', target: null }, eventAgent, resolve)).toEqual({ kind: 'org', flag: 'paused', value: true });
    expect(planControl({ intent: 'read_only_on', target: null }, eventAgent, resolve)).toEqual({ kind: 'org', flag: 'read_only', value: true });
  });

  it('targets the named agent and reports an unknown one', () => {
    expect(planControl({ intent: 'pause_agent', target: 'arquivista' }, eventAgent, resolve)).toEqual({
      kind: 'agent',
      agentId: 'agent-2',
      flag: 'paused',
      value: true,
    });
    expect(planControl({ intent: 'read_only_off', target: 'arquivista' }, eventAgent, resolve)).toEqual({
      kind: 'agent',
      agentId: 'agent-2',
      flag: 'read_only',
      value: false,
    });
    expect(planControl({ intent: 'stop', target: 'fantasma' }, eventAgent, resolve)).toEqual({ kind: 'unknownAgent', target: 'fantasma' });
    expect(planControl({ intent: 'stop', target: 'arquivista' }, eventAgent, resolve)).toEqual({
      kind: 'stop',
      agentId: 'agent-2',
      anyConversation: true,
    });
  });
});

describe('controlNotice', () => {
  it('confirms what it understood and says when there was nothing to stop', () => {
    expect(controlNotice({ kind: 'org', flag: 'paused', value: true }, true, 'Ferrobô')).toContain('retomar tudo');
    expect(controlNotice({ kind: 'stop', agentId: agentIdOf('a'), anyConversation: false }, false, 'Ferrobô')).toContain('Não havia nenhuma run');
    expect(controlNotice({ kind: 'stop', agentId: agentIdOf('a'), anyConversation: false }, true, 'Ferrobô')).toBeNull();
    expect(controlNotice({ kind: 'run', intent: 'none' }, false, 'Ferrobô')).toBeNull();
  });

  it('says nothing changed when a pause or a mode was already in place', () => {
    expect(controlNotice({ kind: 'org', flag: 'paused', value: true }, false, 'Ferrobô')).toContain('Nada mudou');
    expect(controlNotice({ kind: 'agent', agentId: agentIdOf('a'), flag: 'read_only', value: true }, false, 'Ferrobô')).toContain('Nada mudou');
  });
});

describe('controls', () => {
  it('pauses or locks writes when either the org or the agent says so', () => {
    const none = { orgPaused: false, orgReadOnly: false, agentPaused: false, agentReadOnly: false };
    expect(isPaused({ ...none, agentPaused: true })).toBe(true);
    expect(isReadOnly({ ...none, orgReadOnly: true })).toBe(true);
    expect(isPaused(none) || isReadOnly(none)).toBe(false);
  });

  it('reads the reply target of a message', () => {
    expect(replyTargetOfMessage({ source: 'discord', payload: { channelId: 'c1', text: 'oi' } })).toEqual({ channel: 'discord', address: 'c1' });
    expect(replyTargetOfMessage({ source: 'discord', payload: {} })).toBeNull();
  });
});
