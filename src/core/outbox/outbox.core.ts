import type { ReplyTarget } from '../inbox/inbox.types';
import type { DeliveryError } from '../registry/channel.registry';
import { err, ok, type Result } from '../shared/result';
import type { ApprovalId, OutboxId } from '../shared/ids';

export type OutboxDraft =
  | Readonly<{ channel: string; kind: 'message'; body: Readonly<{ address: string; text: string }> }>
  | Readonly<{
      channel: string;
      kind: 'approval_request';
      body: Readonly<{ address: string; text: string; approvalId: ApprovalId }>;
    }>;

export type SendError =
  | Readonly<{ kind: 'emptyText' }>
  | Readonly<{ kind: 'noReplyTarget' }>
  | Readonly<{ kind: 'tooLong'; length: number; maxLength: number }>;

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

export const describeSendError = (error: SendError): string => {
  switch (error.kind) {
    case 'emptyText':
      return 'A mensagem está vazia. Envie um texto com conteúdo.';
    case 'noReplyTarget':
      return 'Não há destino para responder nesta run. Fique em silêncio.';
    case 'tooLong':
      return `A mensagem tem ${String(error.length)} caracteres; o limite é ${String(error.maxLength)}. Encurte ou divida em mais de um send.`;
  }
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
