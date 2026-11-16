import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module';
import { ChatModule } from './features/chat/chat.module';
import { DiscordModule } from './features/discord/discord.module';
import { MemoryModule } from './features/memory/memory.module';
import { TimersModule } from './features/timers/timers.module';
import { WebhooksModule } from './features/webhooks/webhooks.module';

@Module({ imports: [CoreModule, ChatModule, DiscordModule, MemoryModule, TimersModule, WebhooksModule] })
export class AppModule {}
