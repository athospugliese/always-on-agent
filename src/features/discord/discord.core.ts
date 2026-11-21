import { v5 } from 'uuid';
import type { AgentIdentity } from '../../core/agents/agents.core';
import { scopeForAgent } from '../../core/agents/agents.core';
import { APPROVAL_DECIDED } from '../../core/approval/approval.core';
import {
  CURRENT_SCHEMA_VERSION,
  MESSAGE_RECEIVED,
  type EventScope,
  type IncomingDecision,
  type IncomingMessage,
  type NewEvent,
} from '../../core/inbox/inbox.types';
import { err, ok, type Result } from '../../core/shared/result';
import {
  approvalIdOf,
  conversationIdOf,
  personIdOf,
  type ApprovalId,
  type ConversationId,
  type PersonId,
} from '../../core/shared/ids';

export const DISCORD_SOURCE = 'discord';
export const DISCORD_CHANNEL = 'discord';
export const DISCORD_AGENT_CHANNEL = 'discord-agent';

const DISCORD_USER_NAMESPACE = 'b3f1c1f4-6d0a-4c7e-9a52-3f0d6f5d2a71';
const DISCORD_CONVERSATION_NAMESPACE = '2a7c9d1e-5b84-4f36-9c02-8d1b7e4a6f55';

export const personIdForDiscordUser = (discordUserId: string): PersonId =>
  personIdOf(v5(discordUserId, DISCORD_USER_NAMESPACE));

export const conversationIdForChannel = (channelId: string): ConversationId =>
  conversationIdOf(v5(`discord:channel:${channelId}`, DISCORD_CONVERSATION_NAMESPACE));

export type DiscordMessageSnapshot = Readonly<{
  messageId: string;
  channelId: string;
  authorId: string;
  authorIsBot: boolean;
  isDirectMessage: boolean;
  mentionsBot: boolean;
  botRoleIds: ReadonlyArray<string>;
  content: string;
}>;

export type AddressedMessage = Readonly<{
  messageId: string;
  channelId: string;
  authorId: string;
  isDirectMessage: boolean;
  text: string;
}>;

export type MessageReceivedPayload = Readonly<{
  messageId: string;
  channelId: string;
  authorId: string;
  text: string;
  replyChannel: string;
}>;

export type IgnoredMessage = Readonly<{
  kind: 'fromBot' | 'notOwner' | 'notAddressedToBot' | 'emptyText';
}>;

export const stripBotMention = (content: string, botId: string, botRoleIds: ReadonlyArray<string> = []): string =>
  [`<@${botId}>`, `<@!${botId}>`, ...botRoleIds.map((roleId) => `<@&${roleId}>`)]
    .reduce((text, mention) => text.replaceAll(mention, ''), content)
    .trim();

export const classifyMessage = (
  message: DiscordMessageSnapshot,
  ownerDiscordId: string,
  botId: string,
): Result<AddressedMessage, IgnoredMessage> => {
  if (message.authorIsBot) {
    return err({ kind: 'fromBot' });
  }
  if (message.authorId !== ownerDiscordId) {
    return err({ kind: 'notOwner' });
  }
  if (!message.isDirectMessage && !message.mentionsBot && message.botRoleIds.length === 0) {
    return err({ kind: 'notAddressedToBot' });
  }
  const text = stripBotMention(message.content, botId, message.botRoleIds);
  if (text.length === 0) {
    return err({ kind: 'emptyText' });
  }
  return ok({
    messageId: message.messageId,
    channelId: message.channelId,
    authorId: message.authorId,
    isDirectMessage: message.isDirectMessage,
    text,
  });
};

export const replyChannelFor = (isDirectMessage: boolean): string =>
  isDirectMessage ? DISCORD_CHANNEL : DISCORD_AGENT_CHANNEL;

export const incomingMessageFor = (message: AddressedMessage, defaultAgentSlug: string): IncomingMessage => ({
  provider: DISCORD_SOURCE,
  externalAuthorId: message.authorId,
  fallbackPersonId: personIdForDiscordUser(message.authorId),
  text: message.text,
  defaultAgentSlug,
  toEvent: (agent, personId) => messageEventFor(message, agent, personId),
});

export const messageEventFor = (
  message: AddressedMessage,
  agent: AgentIdentity,
  personId: PersonId | null,
): NewEvent => {
  const payload: MessageReceivedPayload = {
    messageId: message.messageId,
    channelId: message.channelId,
    authorId: message.authorId,
    text: message.text,
    replyChannel: replyChannelFor(message.isDirectMessage),
  };
  return {
    scope: scopeForAgent(agent, conversationIdForChannel(message.channelId), personId),
    source: DISCORD_SOURCE,
    sourceId: message.messageId,
    kind: MESSAGE_RECEIVED,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    payload,
  };
};

const PERMANENT_DISCORD_CODES: ReadonlySet<number> = new Set([10003, 10013, 50001, 50007, 50013, 50035]);

export const isPermanentDiscordError = (code: number | string | undefined): boolean =>
  typeof code === 'number' && PERMANENT_DISCORD_CODES.has(code);

export type DiscordConfig = Readonly<{ token: string | null; ownerId: string | null; defaultAgentSlug: string }>;

export const DEFAULT_AGENT_SLUG = 'ferro';

export const parseDiscordConfig = (env: Readonly<Record<string, string | undefined>>): DiscordConfig => ({
  token: env.DISCORD_BOT_TOKEN?.trim() || null,
  ownerId: env.DISCORD_OWNER_ID?.trim() || null,
  defaultAgentSlug: env.DISCORD_DEFAULT_AGENT?.trim() || DEFAULT_AGENT_SLUG,
});

const APPROVAL_PREFIX = 'approval';

export type ApprovalButton = Readonly<{ approvalId: ApprovalId; verdict: 'approved' | 'rejected' }>;

export const approvalCustomId = (approvalId: ApprovalId, verdict: 'approved' | 'rejected'): string =>
  `${APPROVAL_PREFIX}:${approvalId}:${verdict}`;

export const parseApprovalCustomId = (customId: string): ApprovalButton | null => {
  const [prefix, approvalId, verdict] = customId.split(':');
  if (prefix !== APPROVAL_PREFIX || approvalId === undefined || approvalId === '') {
    return null;
  }
  return verdict === 'approved' || verdict === 'rejected' ? { approvalId: approvalIdOf(approvalId), verdict } : null;
};

export type ApprovalInteraction = Readonly<{
  interactionId: string;
  customId: string;
  userId: string;
  channelId: string;
  isDirectMessage: boolean;
}>;

export type ApprovalIgnored = Readonly<{ kind: 'notApprovalButton' | 'notOwner' }>;

export const OWNER_DM_ADDRESS = 'owner';

export const classifyApproval = (
  interaction: ApprovalInteraction,
  ownerDiscordId: string,
): Result<ApprovalButton, ApprovalIgnored> => {
  const button = parseApprovalCustomId(interaction.customId);
  if (button === null) {
    return err({ kind: 'notApprovalButton' });
  }
  return interaction.userId === ownerDiscordId ? ok(button) : err({ kind: 'notOwner' });
};

export const approvalEventFor = (
  interaction: ApprovalInteraction,
  button: ApprovalButton,
  scope: EventScope,
): NewEvent => ({
  scope,
  source: DISCORD_SOURCE,
  sourceId: `interaction:${interaction.interactionId}`,
  kind: APPROVAL_DECIDED,
  schemaVersion: CURRENT_SCHEMA_VERSION,
  payload: {
    approvalId: button.approvalId,
    verdict: button.verdict,
    decidedBy: interaction.userId,
    replyTo: {
      channel: replyChannelFor(interaction.isDirectMessage),
      address: interaction.channelId,
    },
  },
});

export const incomingDecisionFor = (interaction: ApprovalInteraction, button: ApprovalButton): IncomingDecision => ({
  approvalId: button.approvalId,
  toEvent: (scope) => approvalEventFor(interaction, button, scope),
});
