import { describe, expect, it } from 'vitest';
import type { InboxEvent } from '../inbox/inbox.types';
import { deliveryFailureEvent, describeDeliveryFailure, notifiesOnFailure, OUTBOX_FAILED } from './delivery-failure.core';
import { agentIdOf, conversationIdOf, eventIdOf, orgIdOf, outboxIdOf } from '../shared/ids';

const failure = {
  outboxId: outboxIdOf('out-1'),
  orgId: orgIdOf('o'),
  agentId: agentIdOf('a'),
  conversationId: conversationIdOf('c'),
  channel: 'discord',
  address: 'chan',
  text: 'resumo do dia',
  reason: 'Missing Access',
  discardedPaths: ['sent/recent.md'],
};

describe('deliveryFailureEvent', () => {
  it('lands in the inbox of the conversation, deduplicated by the outbox row', () => {
    const event = deliveryFailureEvent(failure);
    expect(event).toMatchObject({
      scope: { orgId: 'o', agentId: 'a', conversationId: 'c', personId: null },
      source: 'outbox',
      sourceId: 'out-1',
      kind: OUTBOX_FAILED,
    });
  });
});

describe('describeDeliveryFailure', () => {
  it('tells the agent what did not arrive and why', () => {
    const event = { ...deliveryFailureEvent(failure), id: eventIdOf('e1'), attempts: 0, createdAt: new Date() } as InboxEvent;
    const described = describeDeliveryFailure(event);
    expect(described.ok && described.value.text).toContain('Missing Access');
    expect(described.ok && described.value.text).toContain('não foram aplicadas: sent/recent.md');
    expect(described.ok && described.value.replyTo).toEqual({ channel: 'discord', address: 'chan' });
  });
});

describe('notifiesOnFailure', () => {
  it('turns off failure reports for replies to a failure', () => {
    expect(notifiesOnFailure([{ kind: 'message.received' }])).toBe(true);
    expect(notifiesOnFailure([{ kind: 'outbox.failed' }])).toBe(false);
  });
});
