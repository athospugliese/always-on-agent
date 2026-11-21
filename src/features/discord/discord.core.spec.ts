import { describe, expect, it } from 'vitest';
import type { AgentIdentity } from '../../core/agents/agents.core';
import { err } from '../../core/shared/result';
import {
  approvalCustomId,
  approvalEventFor,
  classifyApproval,
  classifyMessage,
  conversationIdForChannel,
  incomingDecisionFor,
  incomingMessageFor,
  isPermanentDiscordError,
  messageEventFor,
  parseApprovalCustomId,
  personIdForDiscordUser,
  replyChannelFor,
  stripBotMention,
} from './discord.core';
import { agentIdOf, approvalIdOf, conversationIdOf, orgIdOf, personIdOf } from '../../core/shared/ids';

const owner = '100000000000000001';
const bot = '999';

const agent: AgentIdentity = {
  id: agentIdOf('agent-1'),
  orgId: orgIdOf('org-1'),
  slug: 'ferro',
  displayName: 'Ferrobô',
  avatarUrl: null,
  homeConversationId: conversationIdOf('home-1'),
  status: 'active',
};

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

describe('personIdForDiscordUser', () => {
  it('is deterministic per Discord user', () => {
    expect(personIdForDiscordUser(owner)).toBe(personIdForDiscordUser(owner));
    expect(personIdForDiscordUser(owner)).not.toBe(personIdForDiscordUser('123'));
    expect(personIdForDiscordUser(owner)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('conversationIdForChannel', () => {
  it('derives one conversation per channel', () => {
    expect(conversationIdForChannel('c1')).toBe(conversationIdForChannel('c1'));
    expect(conversationIdForChannel('c1')).not.toBe(conversationIdForChannel('c2'));
    expect(conversationIdForChannel('c1')).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('replyChannelFor', () => {
  it('uses the bot identity in DM and the agent webhook in a guild channel', () => {
    expect(replyChannelFor(true)).toBe('discord');
    expect(replyChannelFor(false)).toBe('discord-agent');
  });
});

describe('classifyMessage', () => {
  it('accepts an owner DM and keeps the message id for dedupe', () => {
    const result = classifyMessage(message, owner, bot);
    expect(result.ok && result.value).toEqual({
      messageId: 'm1',
      channelId: 'c1',
      authorId: owner,
      isDirectMessage: true,
      text: 'oi',
    });
  });

  it('accepts guild messages only when they mention the bot, without the mention', () => {
    const guild = { ...message, isDirectMessage: false, content: `<@${bot}> resumo?` };
    expect(classifyMessage(guild, owner, bot)).toEqual(err({ kind: 'notAddressedToBot' }));
    const mentioned = classifyMessage({ ...guild, mentionsBot: true }, owner, bot);
    expect(mentioned.ok && mentioned.value.text).toBe('resumo?');
  });

  it('ignores bots, other users and empty messages', () => {
    expect(classifyMessage({ ...message, authorIsBot: true }, owner, bot)).toEqual(err({ kind: 'fromBot' }));
    expect(classifyMessage({ ...message, authorId: '1' }, owner, bot)).toEqual(err({ kind: 'notOwner' }));
    expect(classifyMessage({ ...message, content: `<@${bot}>` }, owner, bot)).toEqual(err({ kind: 'emptyText' }));
  });

  it('accepts a mention of the bot managed role and strips it', () => {
    const result = classifyMessage(
      { ...message, isDirectMessage: false, botRoleIds: ['r1'], content: '<@&r1> tudo bem?' },
      owner,
      bot,
    );
    expect(result.ok && result.value.text).toBe('tudo bem?');
  });
});

describe('messageEventFor', () => {
  it('scopes the event to the chosen agent and to the channel conversation', () => {
    const addressed = classifyMessage(message, owner, bot);
    const personId = personIdForDiscordUser(owner);
    expect(addressed.ok && messageEventFor(addressed.value, agent, personId)).toEqual({
      scope: {
        orgId: 'org-1',
        agentId: 'agent-1',
        conversationId: conversationIdForChannel('c1'),
        personId,
      },
      source: 'discord',
      sourceId: 'm1',
      kind: 'message.received',
      schemaVersion: 2,
      payload: {
        messageId: 'm1',
        channelId: 'c1',
        authorId: owner,
        text: 'oi',
        replyChannel: 'discord',
      },
    });
  });
});

describe('incomingMessageFor', () => {
  it('hands the core who wrote, what was written and how to build the event', () => {
    const addressed = classifyMessage(message, owner, bot);
    if (!addressed.ok) {
      throw new Error('fixture should be addressed to the bot');
    }
    const incoming = incomingMessageFor(addressed.value, 'ferro');
    expect(incoming).toMatchObject({
      provider: 'discord',
      externalAuthorId: owner,
      fallbackPersonId: personIdForDiscordUser(owner),
      text: 'oi',
      defaultAgentSlug: 'ferro',
    });
    const linked = personIdOf('linked-person');
    expect(incoming.toEvent(agent, linked)).toEqual(messageEventFor(addressed.value, agent, linked));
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
  const interaction = {
    interactionId: 'i1',
    customId: 'approval:ap-1:rejected',
    userId: owner,
    channelId: 'c1',
    isDirectMessage: false,
  };

  it('round trips the custom id', () => {
    expect(parseApprovalCustomId(approvalCustomId(approvalIdOf('ap-1'), 'approved'))).toEqual({
      approvalId: 'ap-1',
      verdict: 'approved',
    });
    expect(parseApprovalCustomId('approval:ap-1:maybe')).toBeNull();
    expect(parseApprovalCustomId('other:x:approved')).toBeNull();
  });

  it('turns an owner click into an approval.decided event on the scope of the approval', () => {
    const button = classifyApproval(interaction, owner);
    const scope = {
      orgId: orgIdOf('org-1'),
      agentId: agentIdOf('agent-1'),
      conversationId: conversationIdOf('conv-1'),
      personId: personIdForDiscordUser(owner),
    };
    expect(button.ok && approvalEventFor(interaction, button.value, scope)).toEqual({
      scope,
      source: 'discord',
      sourceId: 'interaction:i1',
      kind: 'approval.decided',
      schemaVersion: 2,
      payload: {
        approvalId: 'ap-1',
        verdict: 'rejected',
        decidedBy: owner,
        replyTo: { channel: 'discord-agent', address: 'c1' },
      },
    });
  });

  it('hands the core the approval and how to build the decision event on its scope', () => {
    const button = classifyApproval(interaction, owner);
    if (!button.ok) {
      throw new Error('fixture should be an owner click');
    }
    const scope = {
      orgId: orgIdOf('org-1'),
      agentId: agentIdOf('agent-1'),
      conversationId: conversationIdOf('conv-1'),
      personId: personIdForDiscordUser(owner),
    };
    const decision = incomingDecisionFor(interaction, button.value);
    expect(decision.approvalId).toBe(approvalIdOf('ap-1'));
    expect(decision.toEvent(scope)).toEqual(approvalEventFor(interaction, button.value, scope));
  });

  it('ignores clicks from anyone else', () => {
    expect(classifyApproval({ ...interaction, userId: '42' }, owner)).toEqual(err({ kind: 'notOwner' }));
  });
});
