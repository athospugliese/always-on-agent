import { Global, Module, type OnModuleInit } from '@nestjs/common';
import { EventRouter } from './inbox/event.router';
import { ChannelRegistry } from './outbox/channel.registry';
import { BUILTIN_TOOLS } from './tools/builtin';
import { ToolRegistry } from './tools/tool.registry';

@Global()
@Module({
  providers: [ToolRegistry, EventRouter, ChannelRegistry],
  exports: [ToolRegistry, EventRouter, ChannelRegistry],
})
export class RegistriesModule implements OnModuleInit {
  constructor(private readonly tools: ToolRegistry) {}

  onModuleInit(): void {
    this.tools.register(...BUILTIN_TOOLS);
  }
}
