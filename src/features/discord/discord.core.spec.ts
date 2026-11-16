import { describe, expect, it } from 'vitest';
import { err } from '../../core/shared/result';
import {
  approvalCustomId,
  isPermanentDiscordError,
  parseApprovalCustomId,
  stripBotMention,
  toApprovalEvent,
  toMessageEvent,
  userIdForDiscordUser,
} from './discord.core';

const owner = '1072187000846811216';
const bot = '999';

const message = {
  messageId: 'm1',
  channelId: 'c1',
  authorId: owner,
  authorIsBot: false,
  isDirectMessage: true,
  mentionsBot: false,
  botRoleIds: [],
  content: 'oi',
};

describe('userIdForDiscordUser', () => {
  it('is deterministic per Discord user', () => {
    expect(userIdForDiscordUser(owner)).toBe(userIdForDiscordUser(owner));
    expect(userIdForDiscordUser(owner)).not.toBe(userIdForDiscordUser('123'));
    expect(userIdForDiscordUser(owner)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('toMessageEvent', () => {
  it('turns an owner DM into a message.received event deduped by message id', () => {
    const result = toMessageEvent(message, owner, bot);
    expect(result.ok && result.value).toEqual({
      userId: userIdForDiscordUser(owner),
      source: 'discord',
      sourceId: 'm1',
      kind: 'message.received',
      payload: { messageId: 'm1', channelId: 'c1', authorId: owner, text: 'oi' },
    });
  });

  it('accepts guild messages only when they mention the bot, without the mention', () => {
    const guild = { ...message, isDirectMessage: false, content: `<@${bot}> resumo?` };
    expect(toMessageEvent(guild, owner, bot)).toEqual(err({ kind: 'notAddressedToBot' }));
    const mentioned = toMessageEvent({ ...guild, mentionsBot: true }, owner, bot);
    expect(mentioned.ok && mentioned.value.payload).toMatchObject({ text: 'resumo?' });
  });

  it('ignores bots, other users and empty messages', () => {
    expect(toMessageEvent({ ...message, authorIsBot: true }, owner, bot)).toEqual(err({ kind: 'fromBot' }));
    expect(toMessageEvent({ ...message, authorId: '1' }, owner, bot)).toEqual(err({ kind: 'notOwner' }));
    expect(toMessageEvent({ ...message, content: `<@${bot}>` }, owner, bot)).toEqual(err({ kind: 'emptyText' }));
  });
});

describe('bot role mention', () => {
  it('accepts a mention of the bot managed role and strips it', () => {
    const result = toMessageEvent(
      { ...message, isDirectMessage: false, botRoleIds: ['r1'], content: '<@&r1> tudo bem?' },
      owner,
      bot,
    );
    expect(result.ok && result.value.payload).toMatchObject({ text: 'tudo bem?' });
  });
});

describe('stripBotMention', () => {
  it('removes both mention formats', () => {
    expect(stripBotMention(`<@!${bot}> a <@${bot}>`, bot)).toBe('a');
  });
});

describe('isPermanentDiscordError', () => {
  it('flags unknown channel and missing access as permanent', () => {
    expect(isPermanentDiscordError(10003)).toBe(true);
    expect(isPermanentDiscordError(429)).toBe(false);
    expect(isPermanentDiscordError(undefined)).toBe(false);
  });
});

describe('approval buttons', () => {
  it('round trips the custom id', () => {
    expect(parseApprovalCustomId(approvalCustomId('ap-1', 'approved'))).toEqual({ approvalId: 'ap-1', verdict: 'approved' });
    expect(parseApprovalCustomId('approval:ap-1:maybe')).toBeNull();
    expect(parseApprovalCustomId('other:x:approved')).toBeNull();
  });

  it('turns an owner click into an approval.decided event deduped by interaction id', () => {
    const result = toApprovalEvent(
      { interactionId: 'i1', customId: 'approval:ap-1:rejected', userId: owner, channelId: 'c1' },
      owner,
    );
    expect(result.ok && result.value.verdict).toBe('rejected');
    expect(result.ok && result.value.event).toEqual({
      userId: userIdForDiscordUser(owner),
      source: 'discord',
      sourceId: 'interaction:i1',
      kind: 'approval.decided',
      payload: { approvalId: 'ap-1', verdict: 'rejected', decidedBy: owner, replyTo: { channel: 'discord', address: 'c1' } },
    });
  });

  it('ignores clicks from anyone else', () => {
    expect(
      toApprovalEvent({ interactionId: 'i1', customId: 'approval:ap-1:approved', userId: '42', channelId: 'c1' }, owner),
    ).toEqual(err({ kind: 'notOwner' }));
  });
});
