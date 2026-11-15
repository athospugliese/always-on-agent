import { describe, expect, it } from 'vitest';
import { ok } from '../../core/shared/result';
import { describeMessage } from './chat.core';

const event = (payload: unknown) => ({
  id: 'e1',
  userId: 'u1',
  source: 'discord',
  sourceId: 'm1',
  kind: 'message.received',
  payload,
  attempts: 1,
  createdAt: new Date('2026-11-15T10:00:00Z'),
});

describe('describeMessage', () => {
  it('quotes the text and replies on the source channel', () => {
    expect(describeMessage(event({ channelId: 'c1', text: 'oi "você"' }))).toEqual(
      ok({ text: 'o usuário escreveu: "oi \\"você\\""', replyTo: { channel: 'discord', address: 'c1' } }),
    );
  });

  it('rejects payloads without a channel', () => {
    const result = describeMessage(event({ text: 'oi' }));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.reason).toContain('channelId');
  });
});
