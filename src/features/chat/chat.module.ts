import { Module, type OnModuleInit } from '@nestjs/common';
import { MESSAGE_RECEIVED, type InboxEvent } from '../../core/inbox/inbox.types';
import { EventRouter } from '../../core/inbox/event.router';
import { ToolRegistry } from '../../core/tools/tool.registry';
import { describeMessage } from './chat.core';
import { CHAT_TOOLS } from './chat.tools';

@Module({})
export class ChatModule implements OnModuleInit {
  constructor(
    private readonly tools: ToolRegistry,
    private readonly router: EventRouter,
  ) {}

  onModuleInit(): void {
    this.tools.register(...CHAT_TOOLS);
    this.router.register({ kind: MESSAGE_RECEIVED, describe: (event: InboxEvent) => describeMessage(event) });
  }
}
