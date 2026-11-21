import { Module, type OnModuleInit } from '@nestjs/common';
import { MESSAGE_RECEIVED, type InboxEvent } from '../../core/inbox/inbox.types';
import { EventRouter } from '../../core/registry/event.router';
import { ToolRegistry } from '../../core/registry/tool.registry';
import { describeMessage } from './chat.core';
import { CHAT_INSTRUCTIONS } from './chat.prompt';
import { sendDestination, sendTool } from './chat.tools';

@Module({})
export class ChatModule implements OnModuleInit {
  constructor(
    private readonly tools: ToolRegistry,
    private readonly router: EventRouter,
  ) {}

  onModuleInit(): void {
    this.tools.register({
      name: 'chat',
      instructions: CHAT_INSTRUCTIONS,
      tools: [sendTool],
      writeTools: [sendTool.name],
      replyTools: [sendTool.name],
      destinations: { [sendTool.name]: sendDestination },
    });
    this.router.register({ kind: MESSAGE_RECEIVED, describe: (event: InboxEvent) => describeMessage(event) });
  }
}
