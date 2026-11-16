import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { APP_CONFIG, ConfigModule } from './core/config/config.module';
import type { AppConfig } from './core/config/config.core';
import { DbModule } from './core/db/db.module';
import { InboxRepository } from './core/inbox/inbox.repository';
import { InboxService } from './core/inbox/inbox.service';
import { MESSAGE_RECEIVED } from './core/inbox/inbox.types';
import { OUTBOX_QUEUE, RUNS_QUEUE, TIMERS_QUEUE, TriggerService } from './core/trigger/trigger.service';
import { DISCORD_SOURCE, userIdForDiscordUser } from './features/discord/discord.core';

@Module({
  imports: [
    ConfigModule,
    DbModule,
    BullModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        prefix: config.queuePrefix,
        connection: { url: config.redisUrl, maxRetriesPerRequest: null },
      }),
    }),
    BullModule.registerQueue({ name: RUNS_QUEUE }, { name: OUTBOX_QUEUE }, { name: TIMERS_QUEUE }),
  ],
  providers: [InboxRepository, InboxService, TriggerService],
})
class InjectEventModule {}

const argument = (name: string): string | undefined => {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
};

const main = async (): Promise<void> => {
  const ownerId = argument('owner') ?? process.env.DISCORD_OWNER_ID;
  const text = argument('text');
  const channelId = argument('channel') ?? 'local-test-channel';
  if (ownerId === undefined || text === undefined) {
    throw new Error('Usage: npm run inject -- --text=<message> [--id=<sourceId>] [--channel=<id>] [--owner=<id>]');
  }
  const sourceId = argument('id') ?? `cli-${randomUUID()}`;
  const app = await NestFactory.createApplicationContext(InjectEventModule, { logger: ['error', 'warn', 'log'] });
  const outcome = await app.get(InboxService).enqueue({
    userId: userIdForDiscordUser(ownerId),
    source: DISCORD_SOURCE,
    sourceId,
    kind: MESSAGE_RECEIVED,
    payload: { messageId: sourceId, channelId, authorId: ownerId, text },
  });
  process.stdout.write(`${JSON.stringify({ outcome, sourceId, userId: userIdForDiscordUser(ownerId) })}\n`);
  await app.close();
};

void main();
