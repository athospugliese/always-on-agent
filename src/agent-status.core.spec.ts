import { describe, expect, it } from 'vitest';
import { AGENT_STATUS_USAGE, describeAgentStatusChange, parseAgentStatusRequest } from './agent-status.core';

describe('parseAgentStatusRequest', () => {
  it('reads the agent and the target status from the arguments', () => {
    expect(parseAgentStatusRequest(['node', 'agent-status.js', '--agent=ferro', '--status=archived'])).toEqual({
      ok: true,
      value: { slug: 'ferro', status: 'archived' },
    });
  });

  it('asks for both arguments', () => {
    expect(parseAgentStatusRequest(['--agent=ferro'])).toEqual({ ok: false, error: AGENT_STATUS_USAGE });
    expect(parseAgentStatusRequest(['--status=active'])).toEqual({ ok: false, error: AGENT_STATUS_USAGE });
  });

  it('refuses a status outside the lifecycle', () => {
    const parsed = parseAgentStatusRequest(['--agent=ferro', '--status=paused']);
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.error).toContain('status inválido: paused. Use active, disabled, archived.');
  });
});

describe('describeAgentStatusChange', () => {
  it('shows the transition, or that nothing changed', () => {
    expect(describeAgentStatusChange({ slug: 'ferro', from: 'active', to: 'archived' })).toBe('agent ferro: active -> archived');
    expect(describeAgentStatusChange({ slug: 'ferro', from: 'archived', to: 'archived' })).toBe('agent ferro: already archived');
  });
});
