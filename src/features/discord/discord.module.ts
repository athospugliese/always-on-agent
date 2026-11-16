import { Module, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { ChannelRegistry } from '../../core/registry/channel.registry';
import { DiscordGateway } from './discord.gateway';

@Module({ providers: [DiscordGateway] })
export class DiscordModule implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly gateway: DiscordGateway,
    private readonly channels: ChannelRegistry,
  ) {}

  onModuleInit(): void {
    if (this.gateway.enabled) {
      this.channels.register(this.gateway);
    }
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.gateway.connect();
  }
}
