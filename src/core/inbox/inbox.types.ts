export const MESSAGE_RECEIVED = 'message.received';

export type ReplyTarget = Readonly<{ channel: string; address: string }>;

export type NewEvent = Readonly<{
  userId: string;
  source: string;
  sourceId: string;
  kind: string;
  payload: unknown;
}>;

export type InboxEvent = Readonly<{
  id: string;
  userId: string;
  source: string;
  sourceId: string;
  kind: string;
  payload: unknown;
  attempts: number;
  createdAt: Date;
}>;

export type EventInput = Readonly<{ text: string; replyTo: ReplyTarget | null }>;
