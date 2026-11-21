import { z } from 'zod';

export const MESSAGE_RECEIVED = 'message.received';

export const CURRENT_SCHEMA_VERSION = 2;
export const SUPPORTED_SCHEMA_VERSIONS: ReadonlyArray<number> = [1, 2];

export const replyTargetSchema = z.object({ channel: z.string(), address: z.string() });

export type ReplyTarget = Readonly<z.infer<typeof replyTargetSchema>>;

export type InboxKey = Readonly<{ agentId: string; conversationId: string }>;

export type EventScope = Readonly<{
  orgId: string;
  agentId: string;
  conversationId: string;
  personId: string | null;
}>;

export type NewEvent = Readonly<{
  scope: EventScope;
  source: string;
  sourceId: string;
  kind: string;
  schemaVersion: number;
  payload: unknown;
}>;

export type InboxEvent = Readonly<{
  id: string;
  scope: EventScope;
  source: string;
  sourceId: string;
  kind: string;
  schemaVersion: number;
  payload: unknown;
  attempts: number;
  createdAt: Date;
  controlIntent: string | null;
}>;

export type EventInput = Readonly<{ text: string; replyTo: ReplyTarget | null }>;
