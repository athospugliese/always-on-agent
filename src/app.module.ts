import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module';
import { ChatModule } from './features/chat/chat.module';
import { DiscordModule } from './features/discord/discord.module';

@Module({ imports: [CoreModule, ChatModule, DiscordModule] })
export class AppModule {}
