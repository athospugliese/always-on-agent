import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module';
import { ChatModule } from './features/chat/chat.module';
import { DiscordModule } from './features/discord/discord.module';
import { MemoryModule } from './features/memory/memory.module';

@Module({ imports: [CoreModule, ChatModule, DiscordModule, MemoryModule] })
export class AppModule {}
