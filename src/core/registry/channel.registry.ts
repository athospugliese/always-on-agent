import { Injectable } from '@nestjs/common';
import type { Result } from '../shared/result';
import type { ApprovalId } from '../shared/ids';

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

@Injectable()
export class ChannelRegistry {
  private readonly senders = new Map<string, ChannelSender>();

  register(sender: ChannelSender): void {
    this.senders.set(sender.channel, sender);
  }

  registered(): ReadonlyArray<string> {
    return [...this.senders.keys()];
  }

  find(channel: string): ChannelSender | undefined {
    return this.senders.get(channel);
  }
}
