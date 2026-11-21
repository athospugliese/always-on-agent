import type { ApprovalId } from '../shared/ids';
import type { Result } from '../shared/result';

export type OutboxDraft =
  | Readonly<{ channel: string; kind: 'message'; body: Readonly<{ address: string; text: string }> }>
  | Readonly<{
      channel: string;
      kind: 'approval_request';
      body: Readonly<{ address: string; text: string; approvalId: ApprovalId }>;
    }>;

export type DeliveryError = Readonly<{ kind: 'transient' | 'permanent'; reason: string }>;

export type DeliveryIdentity = Readonly<{ name: string; avatarUrl: string | null }>;

export type Delivery = Readonly<{
  address: string;
  text: string;
  idempotencyKey: string;
  identity: DeliveryIdentity | null;
}>;

export interface ChannelSender {
  readonly channel: string;
  send(delivery: Delivery): Promise<Result<void, DeliveryError>>;
  sendApprovalRequest?(delivery: Delivery, approvalId: ApprovalId): Promise<Result<void, DeliveryError>>;
}
