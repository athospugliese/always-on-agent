import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module';
import { ChatModule } from './features/chat/chat.module';
import { DiscordModule } from './features/discord/discord.module';
import { ToolSlicesModule } from './tool-slices.module';

@Module({ imports: [CoreModule, ChatModule, DiscordModule, ToolSlicesModule] })
export class AppModule {}
