import './core/agent/tracing-bootstrap';
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { describeAgentStatusChange, parseAgentStatusRequest } from './agent-status.core';
import { AgentLifecycleService } from './core/agents/agent-lifecycle.service';
import { AgentsModule } from './core/agents/agents.module';
import { describeAgentLookupError } from './core/agents/agents.errors';
import { ConfigModule } from './core/config/config.module';
import { DbModule } from './core/db/db.module';
import { OrgRepository } from './core/org/org.repository';
import { RegistriesModule } from './core/registries.module';

@Module({
  imports: [ConfigModule, DbModule, RegistriesModule, AgentsModule],
  providers: [OrgRepository],
})
class AgentStatusModule {}

const main = async (): Promise<void> => {
  const request = parseAgentStatusRequest(process.argv);
  if (!request.ok) {
    throw new Error(request.error);
  }
  const app = await NestFactory.createApplicationContext(AgentStatusModule, { logger: ['error', 'warn'] });
  try {
    const org = await app.get(OrgRepository).defaultOrg();
    if (org === null) {
      throw new Error('No org seeded. Run npm run seed first.');
    }
    const changed = await app
      .get(AgentLifecycleService)
      .setStatus(org.id, request.value.slug, request.value.status, new Date());
    if (!changed.ok) {
      throw new Error(describeAgentLookupError(changed.error));
    }
    process.stdout.write(`${describeAgentStatusChange(changed.value)}\n`);
  } finally {
    await app.close();
  }
};

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
