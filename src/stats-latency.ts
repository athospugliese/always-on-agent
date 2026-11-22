import './core/agent/tracing-bootstrap';
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigModule } from './core/config/config.module';
import { DbModule } from './core/db/db.module';
import { OrgRepository } from './core/org/org.repository';
import { parseLatencyRequest, renderLatency } from './core/usage/latency.core';
import { RunUsageRepository } from './core/usage/run-usage.repository';

@Module({
  imports: [ConfigModule, DbModule],
  providers: [OrgRepository, RunUsageRepository],
})
class StatsLatencyModule {}

const DAY_MS = 86_400_000;

const main = async (): Promise<void> => {
  const request = parseLatencyRequest(process.argv);
  if (!request.ok) {
    throw new Error(request.error);
  }
  const app = await NestFactory.createApplicationContext(StatsLatencyModule, { logger: ['error', 'warn'] });
  try {
    const org = await app.get(OrgRepository).defaultOrg();
    if (org === null) {
      throw new Error('No org seeded. Run npm run seed first.');
    }
    const since = new Date(Date.now() - request.value.days * DAY_MS);
    const rows = await app.get(RunUsageRepository).latencyByAgent(org.id, since, request.value.slug);
    process.stdout.write(`${renderLatency(rows, request.value.days)}\n`);
  } finally {
    await app.close();
  }
};

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
