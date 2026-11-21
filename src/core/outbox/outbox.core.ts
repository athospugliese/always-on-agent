import type { ReplyTarget } from '../inbox/inbox.types';
import type { SendError } from './outbox.errors';
import type { DeliveryError, OutboxDraft } from './outbox.types';
import { err, ok, type Result } from '../shared/result';
import type { OutboxId } from '../shared/ids';

export const MAX_MESSAGE_LENGTH = 2000;

export const planSend = (
  text: string,
  replyTo: ReplyTarget | null,
  maxLength: number,
): Result<OutboxDraft, SendError> => {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return err({ kind: 'emptyText' });
  }
  if (trimmed.length > maxLength) {
    return err({ kind: 'tooLong', length: trimmed.length, maxLength });
  }
  if (replyTo === null) {
    return err({ kind: 'noReplyTarget' });
  }
  return ok({ channel: replyTo.channel, kind: 'message', body: { address: replyTo.address, text: trimmed } });
};

export const MAX_IDEMPOTENCY_KEY_LENGTH = 25;

export const idempotencyKeyFor = (outboxId: OutboxId): string =>
  outboxId.replaceAll('-', '').slice(0, MAX_IDEMPOTENCY_KEY_LENGTH);

export type DeliveryPlan =
  | Readonly<{ kind: 'markSent' }>
  | Readonly<{ kind: 'retryLater'; reason: string }>
  | Readonly<{ kind: 'markFailed'; reason: string }>;

export const planDelivery = (
  outcome: Result<void, DeliveryError>,
  attempts: number,
  maxAttempts: number,
): DeliveryPlan => {
  if (outcome.ok) {
    return { kind: 'markSent' };
  }
  if (outcome.error.kind === 'permanent' || attempts >= maxAttempts) {
    return { kind: 'markFailed', reason: outcome.error.reason };
  }
  return { kind: 'retryLater', reason: outcome.error.reason };
};
