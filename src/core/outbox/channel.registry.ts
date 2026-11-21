import { Injectable } from '@nestjs/common';
import type { ChannelSender } from './outbox.types';

@Injectable()
export class ChannelRegistry {
  private readonly senders = new Map<string, ChannelSender>();

  register(sender: ChannelSender): void {
    if (this.senders.has(sender.channel)) {
      throw new Error(`Channel sender already registered for channel ${sender.channel}`);
    }
    this.senders.set(sender.channel, sender);
  }

  registered(): ReadonlyArray<string> {
    return [...this.senders.keys()];
  }

  find(channel: string): ChannelSender | undefined {
    return this.senders.get(channel);
  }
}
