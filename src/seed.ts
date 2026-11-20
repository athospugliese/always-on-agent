import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigModule } from './core/config/config.module';
import { DB, type Database, DbModule } from './core/db/db.module';
import { memory } from './core/db/schema';
import { INSTRUCTIONS_PATH, NOTES_INDEX_PATH } from './core/memory/memory.core';
import { userIdForDiscordUser } from './features/discord/discord.core';

@Module({ imports: [ConfigModule, DbModule] })
class SeedModule {}

const BASELINE_MEMORY: ReadonlyArray<Readonly<{ path: string; content: string }>> = [
  { path: INSTRUCTIONS_PATH, content: '# Instruções do usuário\n' },
  { path: NOTES_INDEX_PATH, content: '# Índice de notas\n' },
];

const argument = (name: string): string | undefined => {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
};

const seedOwnerMemory = async (db: Database, userId: string): Promise<ReadonlyArray<string>> => {
  const inserted = await db
    .insert(memory)
    .values(BASELINE_MEMORY.map((file) => ({ userId, path: file.path, content: file.content })))
    .onConflictDoNothing({ target: [memory.userId, memory.path] })
    .returning({ path: memory.path });
  return inserted.map((row) => row.path);
};

const report = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const main = async (): Promise<void> => {
  const ownerDiscordId = argument('owner') ?? process.env.DISCORD_OWNER_ID;
  if (ownerDiscordId === undefined || ownerDiscordId.trim() === '') {
    throw new Error('Set DISCORD_OWNER_ID in .env or pass --owner=<discord user id>.');
  }
  const userId = userIdForDiscordUser(ownerDiscordId.trim());
  const app = await NestFactory.createApplicationContext(SeedModule, { logger: ['error', 'warn'] });
  const created = await seedOwnerMemory(app.get<Database>(DB), userId);
  report(`owner user_id: ${userId}`);
  for (const file of BASELINE_MEMORY) {
    report(`memory ${file.path}: ${created.includes(file.path) ? 'created' : 'already present'}`);
  }
  await app.close();
};

void main();
