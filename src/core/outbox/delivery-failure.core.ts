import { z } from 'zod';
import type { EventDescribeError } from '../registry/event.router';
import { CURRENT_SCHEMA_VERSION, type EventInput, type InboxEvent, type NewEvent } from '../inbox/inbox.types';
import { err, ok, type Result } from '../shared/result';
import { outboxIdOf, type AgentId, type ConversationId, type OrgId } from '../shared/ids';

export const OUTBOX_FAILED = 'outbox.failed';
export const OUTBOX_SOURCE = 'outbox';

const failurePayloadSchema = z.object({
  outboxId: z.string().transform(outboxIdOf),
  channel: z.string(),
  address: z.string(),
  text: z.string(),
  reason: z.string(),
  discardedPaths: z.array(z.string()).readonly().default([]),
});

export type DeliveryFailurePayload = Readonly<z.infer<typeof failurePayloadSchema>>;

export type DeliveryFailure = DeliveryFailurePayload & Readonly<{ orgId: OrgId; agentId: AgentId; conversationId: ConversationId }>;

export const deliveryFailureEvent = (failure: DeliveryFailure): NewEvent => {
  const payload: DeliveryFailurePayload = {
    outboxId: failure.outboxId,
    channel: failure.channel,
    address: failure.address,
    text: failure.text,
    reason: failure.reason,
    discardedPaths: failure.discardedPaths,
  };
  return {
    scope: { orgId: failure.orgId, agentId: failure.agentId, conversationId: failure.conversationId, personId: null },
    source: OUTBOX_SOURCE,
    sourceId: failure.outboxId,
    kind: OUTBOX_FAILED,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    payload,
  };
};

export const describeDeliveryFailure = (event: InboxEvent): Result<EventInput, EventDescribeError> => {
  const parsed = failurePayloadSchema.safeParse(event.payload);
  if (!parsed.success) {
    return err({
      kind: 'invalidPayload',
      eventId: event.id,
      reason: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    });
  }
  const { channel, address, text, reason, discardedPaths } = parsed.data;
  const discarded =
    discardedPaths.length === 0 ? '' : ` As escritas que dependiam dessa entrega não foram aplicadas: ${discardedPaths.join(', ')}.`;
  return ok({
    text: `a entrega de uma mensagem sua falhou de vez (canal ${channel}, motivo: ${reason}). Texto que não chegou: ${JSON.stringify(text)}. Decida se tenta de novo, encurta a mensagem ou fica em silêncio; uma nova falha não volta como evento.${discarded}`,
    replyTo: { channel, address },
  });
};

export const notifiesOnFailure = (events: ReadonlyArray<Pick<InboxEvent, 'kind'>>): boolean =>
  !events.some((event) => event.kind === OUTBOX_FAILED);
