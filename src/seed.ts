import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigModule } from './core/config/config.module';
import { DB, type Database, DbModule } from './core/db/db.module';
import { memory } from './core/db/schema';
import { BASELINE_MEMORY, describeSeeded, resolveOwner } from './seed.core';

@Module({ imports: [ConfigModule, DbModule] })
class SeedModule {}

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
  const owner = resolveOwner(process.env, process.argv);
  if (!owner.ok) {
    throw new Error(owner.error.message);
  }
  const app = await NestFactory.createApplicationContext(SeedModule, { logger: ['error', 'warn'] });
  try {
    const created = await seedOwnerMemory(app.get<Database>(DB), owner.value.userId);
    report(`owner user_id: ${owner.value.userId}`);
    for (const file of BASELINE_MEMORY) {
      report(describeSeeded(file, created));
    }
  } finally {
    await app.close();
  }
};

void main();
