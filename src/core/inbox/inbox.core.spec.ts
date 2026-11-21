import { describe, expect, it } from 'vitest';
import { err, ok } from '../shared/result';
import { buildRunInput, eventOfIncoming, RUN_PRIORITY, runPriorityOf, type DescribeEvent } from './inbox.core';
import type { IncomingMessage, InboxEvent } from './inbox.types';
import { agentIdOf, conversationIdOf, eventIdOf, orgIdOf, personIdOf } from '../shared/ids';

const event = (id: string, at: string, payload: unknown, kind = 'message.received'): InboxEvent => ({
  id: eventIdOf(id),
  scope: {
    orgId: orgIdOf('org-1'),
    agentId: agentIdOf('agent-1'),
    conversationId: conversationIdOf('conv-1'),
    personId: personIdOf('person-1'),
  },
  source: 'discord',
  sourceId: `src-${id}`,
  kind,
  schemaVersion: 2,
  payload,
  attempts: 1,
  controlIntent: null,
  createdAt: new Date(at),
});

const describeText: DescribeEvent = (inboxEvent) => {
  const payload = inboxEvent.payload as { text: string; channelId?: string };
  return inboxEvent.kind === 'message.received'
    ? ok({
        text: payload.text,
        replyTo: payload.channelId ? { channel: 'discord', address: payload.channelId } : null,
      })
    : err({ kind: 'unknownEventKind', eventId: inboxEvent.id, eventKind: inboxEvent.kind });
};

describe('buildRunInput', () => {
  it('rejects an empty batch', () => {
    expect(buildRunInput([], describeText, 'UTC', new Date('2026-11-15T10:00:00Z'))).toEqual(err({ kind: 'emptyBatch' }));
  });

  it('merges a batch in chronological order and keeps the latest reply target', () => {
    const result = buildRunInput(
      [
        event('b', '2026-11-15T10:00:02Z', { text: 'segunda', channelId: 'c2' }),
        event('a', '2026-11-15T10:00:01Z', { text: 'primeira', channelId: 'c1' }),
        event('c', '2026-11-15T10:00:03Z', { text: 'terceira' }),
      ],
      describeText,
      'America/Sao_Paulo',
      new Date('2026-11-15T10:05:00Z'),
    );
    expect(result).toEqual(
      ok({
        text: [
          'Novos eventos desde a última run:',
          '[2026-11-15T10:00:01.000Z · 15/11/2026, 07:00:01 America/Sao_Paulo] message.received: primeira',
          '[2026-11-15T10:00:02.000Z · 15/11/2026, 07:00:02 America/Sao_Paulo] message.received: segunda',
          '[2026-11-15T10:00:03.000Z · 15/11/2026, 07:00:03 America/Sao_Paulo] message.received: terceira',
          'Agora: 2026-11-15T10:05:00.000Z · 15/11/2026, 07:05:00 America/Sao_Paulo',
        ].join('\n'),
        replyTo: { channel: 'discord', address: 'c2' },
        eventIds: ['a', 'b', 'c'],
      }),
    );
  });

  it('returns the first describe error', () => {
    const result = buildRunInput([event('x', '2026-11-15T10:00:00Z', {}, 'mystery')], describeText, 'UTC', new Date('2026-11-15T10:00:00Z'));
    expect(result).toEqual(err({ kind: 'unknownEventKind', eventId: 'x', eventKind: 'mystery' }));
  });
});

describe('runPriorityOf', () => {
  const scope = { orgId: orgIdOf('o'), agentId: agentIdOf('a'), conversationId: conversationIdOf('c'), personId: null };

  it('puts events from a person and approval decisions ahead of routines', () => {
    expect(runPriorityOf({ kind: 'message.received', scope: { ...scope, personId: personIdOf('p') } })).toBe(RUN_PRIORITY.person);
    expect(runPriorityOf({ kind: 'approval.decided', scope })).toBe(RUN_PRIORITY.person);
    expect(runPriorityOf({ kind: 'timer.due', scope })).toBe(RUN_PRIORITY.routine);
  });

  it('ranks recovery between people and routines, with lower numbers first in BullMQ', () => {
    expect(RUN_PRIORITY.person).toBeLessThan(RUN_PRIORITY.recovery);
    expect(RUN_PRIORITY.recovery).toBeLessThan(RUN_PRIORITY.routine);
  });
});

describe('eventOfIncoming', () => {
  const agent = {
    id: agentIdOf('agent-1'),
    orgId: orgIdOf('org-1'),
    slug: 'ferro',
    displayName: 'Ferrobô',
    avatarUrl: null,
    homeConversationId: conversationIdOf('home-1'),
    status: 'active' as const,
  };
  const message: IncomingMessage = {
    provider: 'discord',
    externalAuthorId: 'author-1',
    fallbackPersonId: personIdOf('derived'),
    text: 'oi',
    defaultAgentSlug: 'ferro',
    toEvent: (target, personId) => ({
      scope: { orgId: target.orgId, agentId: target.id, conversationId: conversationIdOf('conv-1'), personId },
      source: 'discord',
      sourceId: 'm1',
      kind: 'message.received',
      schemaVersion: 2,
      payload: { text: 'oi' },
    }),
  };

  it('builds the event for the linked person, or for the fallback when there is none', () => {
    expect(eventOfIncoming(message, agent, personIdOf('linked')).scope.personId).toBe('linked');
    expect(eventOfIncoming(message, agent, null).scope.personId).toBe('derived');
  });
});
