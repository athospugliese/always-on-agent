import { v5 } from 'uuid';
import type { NewEvent } from '../../core/inbox/inbox.types';
import { err, ok, type Result } from '../../core/shared/result';

export const DISCORD_SOURCE = 'discord';
export const DISCORD_CHANNEL = 'discord';
export const MESSAGE_RECEIVED = 'message.received';

const DISCORD_USER_NAMESPACE = 'b3f1c1f4-6d0a-4c7e-9a52-3f0d6f5d2a71';

export type DiscordMessageSnapshot = Readonly<{
  messageId: string;
  channelId: string;
  authorId: string;
  authorIsBot: boolean;
  isDirectMessage: boolean;
  mentionsBot: boolean;
  content: string;
}>;

export type MessageReceivedPayload = Readonly<{
  messageId: string;
  channelId: string;
  authorId: string;
  text: string;
}>;

export type IgnoredMessage = Readonly<{
  kind: 'fromBot' | 'notOwner' | 'notAddressedToBot' | 'emptyText';
}>;

export const userIdForDiscordUser = (discordUserId: string): string => v5(discordUserId, DISCORD_USER_NAMESPACE);

export const stripBotMention = (content: string, botId: string): string =>
  content.replaceAll(`<@${botId}>`, '').replaceAll(`<@!${botId}>`, '').trim();

export const toMessageEvent = (
  message: DiscordMessageSnapshot,
  ownerDiscordId: string,
  botId: string,
): Result<NewEvent, IgnoredMessage> => {
  if (message.authorIsBot) {
    return err({ kind: 'fromBot' });
  }
  if (message.authorId !== ownerDiscordId) {
    return err({ kind: 'notOwner' });
  }
  if (!message.isDirectMessage && !message.mentionsBot) {
    return err({ kind: 'notAddressedToBot' });
  }
  const text = stripBotMention(message.content, botId);
  if (text.length === 0) {
    return err({ kind: 'emptyText' });
  }
  const payload: MessageReceivedPayload = {
    messageId: message.messageId,
    channelId: message.channelId,
    authorId: message.authorId,
    text,
  };
  return ok({
    userId: userIdForDiscordUser(message.authorId),
    source: DISCORD_SOURCE,
    sourceId: message.messageId,
    kind: MESSAGE_RECEIVED,
    payload,
  });
};

const PERMANENT_DISCORD_CODES: ReadonlySet<number> = new Set([10003, 10013, 50001, 50007, 50013]);

export const isPermanentDiscordError = (code: number | string | undefined): boolean =>
  typeof code === 'number' && PERMANENT_DISCORD_CODES.has(code);

export type DiscordConfig = Readonly<{ token: string | null; ownerId: string | null }>;

export const parseDiscordConfig = (env: Readonly<Record<string, string | undefined>>): DiscordConfig => ({
  token: env.DISCORD_BOT_TOKEN?.trim() || null,
  ownerId: env.DISCORD_OWNER_ID?.trim() || null,
});
