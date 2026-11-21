import { z } from 'zod';
import { type EventInput, type InboxEvent } from '../../core/inbox/inbox.types';
import type { EventDescribeError } from '../../core/registry/event.router';
import { err, ok, type Result } from '../../core/shared/result';

export const MAX_MESSAGE_LENGTH = 2000;

const messagePayload = z.object({
  channelId: z.string().min(1),
  text: z.string(),
  replyChannel: z.string().min(1).optional(),
});

export const describeMessage = (event: InboxEvent): Result<EventInput, EventDescribeError> => {
  const parsed = messagePayload.safeParse(event.payload);
  if (!parsed.success) {
    return err({
      kind: 'invalidPayload',
      eventId: event.id,
      reason: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    });
  }
  return ok({
    text: `o usuário escreveu: ${JSON.stringify(parsed.data.text)}`,
    replyTo: { channel: parsed.data.replyChannel ?? event.source, address: parsed.data.channelId },
  });
};
