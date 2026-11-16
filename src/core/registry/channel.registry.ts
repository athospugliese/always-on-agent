import { Injectable } from '@nestjs/common';
import type { Result } from '../shared/result';

export type DeliveryError = Readonly<{ kind: 'transient' | 'permanent'; reason: string }>;

export interface ChannelSender {
  readonly channel: string;
  send(address: string, text: string, idempotencyKey: string): Promise<Result<void, DeliveryError>>;
  sendApprovalRequest?(
    address: string,
    text: string,
    approvalId: string,
    idempotencyKey: string,
  ): Promise<Result<void, DeliveryError>>;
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
