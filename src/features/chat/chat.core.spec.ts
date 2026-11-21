import { describe, expect, it } from 'vitest';
import type { InboxEvent } from '../../core/inbox/inbox.types';
import { ok } from '../../core/shared/result';
import { describeMessage } from './chat.core';

const event = (payload: unknown, schemaVersion = 2): InboxEvent => ({
  id: 'e1',
  scope: { orgId: 'org-1', agentId: 'agent-1', conversationId: 'conv-1', personId: 'person-1' },
  source: 'discord',
  sourceId: 'm1',
  kind: 'message.received',
  schemaVersion,
  payload,
  attempts: 1,
  controlIntent: null,
  createdAt: new Date('2026-11-15T10:00:00Z'),
});

describe('describeMessage', () => {
  it('quotes the text and replies on the channel the gateway chose', () => {
    expect(
      describeMessage(event({ channelId: 'c1', text: 'oi "você"', replyChannel: 'discord-agent' })),
    ).toEqual(
      ok({ text: 'o usuário escreveu: "oi \\"você\\""', replyTo: { channel: 'discord-agent', address: 'c1' } }),
    );
  });

  it('falls back to the event source for payloads of the previous schema version', () => {
    expect(describeMessage(event({ channelId: 'c1', text: 'oi' }, 1))).toEqual(
      ok({ text: 'o usuário escreveu: "oi"', replyTo: { channel: 'discord', address: 'c1' } }),
    );
  });

  it('rejects payloads without a channel', () => {
    const result = describeMessage(event({ text: 'oi' }));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.reason).toContain('channelId');
  });
});
