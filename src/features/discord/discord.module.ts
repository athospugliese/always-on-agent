import { Module, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { ChannelRegistry } from '../../core/registry/channel.registry';
import { DiscordAgentSender } from './discord-agent.sender';
import { DiscordGateway } from './discord.gateway';

@Module({ providers: [DiscordGateway, DiscordAgentSender] })
export class DiscordModule implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly gateway: DiscordGateway,
    private readonly agentSender: DiscordAgentSender,
    private readonly channels: ChannelRegistry,
  ) {}

  onModuleInit(): void {
    if (this.gateway.enabled) {
      this.channels.register(this.gateway);
      this.channels.register(this.agentSender);
    }
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.gateway.connect();
  }
}
