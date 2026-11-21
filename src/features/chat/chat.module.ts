import { Module, type OnModuleInit } from '@nestjs/common';
import { EventRouter, MESSAGE_RECEIVED, type InboxEvent } from '../../core/inbox';
import { describeMessage } from './chat.core';

@Module({})
export class ChatModule implements OnModuleInit {
  constructor(private readonly router: EventRouter) {}

  onModuleInit(): void {
    this.router.register({ kind: MESSAGE_RECEIVED, describe: (event: InboxEvent) => describeMessage(event) });
  }
}
