import './core/agent/tracing-bootstrap';
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { APP_CONFIG, ConfigModule } from './core/config/config.module';
import type { AppConfig } from './core/config/config.core';
import { AgentDirectory } from './core/agents/agent.directory';
import { AgentsModule } from './core/agents/agents.module';
import { RegistriesModule } from './core/registries.module';
import { describeAgentLookupError } from './core/agents/agents.errors';
import { ApprovalRepository } from './core/approval/approval.repository';
import { DbModule } from './core/db/db.module';
import { resolveAgentSlug } from './seed.core';
import { ToolSlicesModule } from './tool-slices.module';
import { OrgRepository } from './core/org/org.repository';
import { InboxRepository } from './core/inbox/inbox.repository';
import { InboxService } from './core/inbox/inbox.service';
import { CONTROL_QUEUE, OUTBOX_QUEUE, RUNS_QUEUE, TIMERS_QUEUE, TriggerService } from './core/trigger/trigger.service';
import { incomingMessageFor, messageEventFor, personIdForDiscordUser } from './features/discord/discord.core';

@Module({
  imports: [
    ConfigModule,
    DbModule,
    RegistriesModule,
    AgentsModule,
    ToolSlicesModule,
    BullModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        prefix: config.queuePrefix,
        connection: { url: config.redisUrl, maxRetriesPerRequest: null },
      }),
    }),
    BullModule.registerQueue({ name: RUNS_QUEUE }, { name: OUTBOX_QUEUE }, { name: TIMERS_QUEUE }, { name: CONTROL_QUEUE }),
  ],
  providers: [InboxRepository, InboxService, TriggerService, OrgRepository, ApprovalRepository],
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
  const forcedAgentSlug = argument('agent')?.trim() ?? '';
  if (ownerId === undefined || text === undefined) {
    throw new Error(
      'Usage: npm run inject -- --text=<message> [--agent=<slug>] [--id=<sourceId>] [--channel=<id>] [--owner=<id>]',
    );
  }
  const sourceId = argument('id') ?? `cli-${randomUUID()}`;
  const app = await NestFactory.createApplicationContext(InjectEventModule, { logger: ['error', 'warn', 'log'] });
  try {
    const inbox = app.get(InboxService);
    const message = { messageId: sourceId, channelId, authorId: ownerId, isDirectMessage: false, text };
    if (forcedAgentSlug === '') {
      const routed = await inbox.ingestMessage(incomingMessageFor(message, resolveAgentSlug(process.env, process.argv)));
      const summary =
        routed.kind === 'noOrg' || routed.kind === 'noAgent'
          ? { outcome: routed.kind, sourceId }
          : { outcome: routed.kind, sourceId, agent: routed.agent.slug, reason: routed.reason };
      process.stdout.write(`${JSON.stringify(summary)}\n`);
      return;
    }
    const org = await app.get(OrgRepository).defaultOrg();
    if (org === null) {
      throw new Error('No org seeded. Run npm run seed first.');
    }
    const found = await app.get(AgentDirectory).findBySlug(org.id, forcedAgentSlug);
    if (!found.ok) {
      throw new Error(`${describeAgentLookupError(found.error)} Run npm run seed first.`);
    }
    const agent = found.value;
    if (agent.status !== 'active') {
      throw new Error(`Agent ${agent.slug} is ${agent.status}. Activate it with npm run agent:status first.`);
    }
    const outcome = await inbox.enqueue(messageEventFor(message, agent, personIdForDiscordUser(ownerId)));
    process.stdout.write(`${JSON.stringify({ outcome, sourceId, agent: agent.slug, reason: 'forced' })}\n`);
  } finally {
    await app.close();
  }
};

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
