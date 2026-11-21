import './core/agent/tracing-bootstrap';
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AgentRepository } from './core/agents/agent.repository';
import {
  definitionMatchesVersion,
  parseAgentDefinition,
  type AgentDefinition,
} from './core/agents/agent-definition.core';
import { describeDefinitionError } from './core/agents/agents.errors';
import { ConfigModule } from './core/config/config.module';
import { DB, type Database, DbModule } from './core/db/db.module';
import { memory } from './core/db/schema';
import { MemoryRepository } from './core/memory/memory.repository';
import { PersonTimezoneService } from './core/memory/person-timezone.service';
import { OrgRepository } from './core/org/org.repository';
import { RoutineImportService } from './core/routines/routine-import.service';
import { RoutineRepository } from './core/routines/routine.repository';
import { DEFAULT_AGENT_SLUG, DISCORD_SOURCE } from './features/discord/discord.core';
import { BUILTIN_TOOLS } from './core/tools/builtin';
import type { ToolDefinition } from './core/tools/tool.types';
import { agentToolsFinding, REPLY_TOOL_NAME } from './core/tools/tools.core';
import { TIMER_TOOLS } from './features/timers/timers.tools';
import { webhookTools } from './features/webhooks/webhooks.tools';
import {
  AGENTS_DIRECTORY,
  BASELINE_MEMORY,
  DEFAULT_ORG_NAME,
  describeAgentSeed,
  describeSeeded,
  OWNER_DISPLAY_NAME,
  ROUTINES_DIRECTORY,
  resolveOwner,
  type AgentSeedOutcome,
} from './seed.core';
import {
  agentIdOf,
  agentVersionIdOf,
  conversationIdOf,
  orgIdOf,
  type AgentId,
  type OrgId,
  type PersonId,
} from './core/shared/ids';

@Module({
  imports: [ConfigModule, DbModule],
  providers: [
    AgentRepository,
    OrgRepository,
    RoutineRepository,
    RoutineImportService,
    MemoryRepository,
    PersonTimezoneService,
  ],
})
class SeedModule {}

const TOOL_CATALOG: ReadonlyArray<ToolDefinition> = [...BUILTIN_TOOLS, ...TIMER_TOOLS, ...webhookTools([])];

const report = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const loadDefinitions = async (): Promise<ReadonlyArray<AgentDefinition>> => {
  const files = (await readdir(AGENTS_DIRECTORY)).filter((name) => name.endsWith('.md')).sort();
  const definitions: AgentDefinition[] = [];
  for (const file of files) {
    const raw = await readFile(join(AGENTS_DIRECTORY, file), 'utf8');
    const parsed = parseAgentDefinition(raw);
    if (!parsed.ok) {
      throw new Error(`${file}: ${describeDefinitionError(parsed.error)}`);
    }
    const finding = agentToolsFinding(parsed.value.toolNames, parsed.value.toolConfig, TOOL_CATALOG, REPLY_TOOL_NAME);
    if (finding?.level === 'error') {
      throw new Error(`${file}: ${finding.message}`);
    }
    if (finding !== null) {
      report(`${file}: aviso: ${finding.message}`);
    }
    definitions.push(parsed.value);
  }
  return definitions;
};

const routineFiles = async (): Promise<ReadonlyArray<string>> => {
  try {
    return (await readdir(ROUTINES_DIRECTORY)).filter((name) => name.endsWith('.md')).sort();
  } catch {
    return [];
  }
};

const seedRoutines = async (importer: RoutineImportService, orgId: OrgId, ownerPersonId: PersonId): Promise<void> => {
  for (const file of await routineFiles()) {
    const raw = await readFile(join(ROUTINES_DIRECTORY, file), 'utf8');
    const imported = await importer.importFile(raw, orgId, ownerPersonId, new Date());
    if (!imported.ok) {
      throw new Error(`${file}: ${imported.error}`);
    }
    report(`routine ${imported.value.slug}: ${imported.value.outcome}`);
  }
};

const seedAgent = async (
  db: Database,
  agents: AgentRepository,
  orgId: OrgId,
  definition: AgentDefinition,
): Promise<AgentSeedOutcome> => {
  const existing = await agents.findBySlug(orgId, definition.slug);
  if (existing === null) {
    await db.transaction(async (tx) => {
      await agents.insertAgent(
        tx,
        {
          id: agentIdOf(randomUUID()),
          orgId,
          slug: definition.slug,
          displayName: definition.displayName,
          avatarUrl: definition.avatarUrl,
          homeConversationId: conversationIdOf(randomUUID()),
          version: {
            description: definition.description,
            instructions: definition.instructions,
            model: definition.model,
            toolNames: definition.toolNames,
            toolConfig: definition.toolConfig,
          },
        },
        agentVersionIdOf(randomUUID()),
      );
    });
    return 'created';
  }
  const resolved = await agents.resolve(existing.id);
  if (resolved.ok && definitionMatchesVersion(definition, resolved.value.version)) {
    return 'unchanged';
  }
  const versionId = agentVersionIdOf(randomUUID());
  const nextVersion = await agents.nextVersionNumber(existing.id);
  await db.transaction(async (tx) => {
    await agents.insertVersion(tx, existing.id, versionId, nextVersion, {
      description: definition.description,
      instructions: definition.instructions,
      model: definition.model,
      toolNames: definition.toolNames,
      toolConfig: definition.toolConfig,
    });
    await agents.setActiveVersion(tx, existing.id, versionId);
    await agents.updateIdentity(tx, existing.id, {
      displayName: definition.displayName,
      avatarUrl: definition.avatarUrl,
    });
  });
  return 'newVersion';
};

const seedBaselineMemory = async (
  db: Database,
  orgId: OrgId,
  agentId: AgentId,
  personId: PersonId,
): Promise<ReadonlyArray<string>> => {
  const inserted = await db
    .insert(memory)
    .values(
      BASELINE_MEMORY.map((file) => ({
        id: randomUUID(),
        orgId,
        scope: 'person',
        agentId,
        personId,
        path: file.path,
        content: file.content,
      })),
    )
    .onConflictDoNothing({
      target: [memory.orgId, memory.scope, memory.agentId, memory.personId, memory.path],
    })
    .returning({ path: memory.path });
  return inserted.map((row) => row.path);
};

const main = async (): Promise<void> => {
  const owner = resolveOwner(process.env, process.argv);
  if (!owner.ok) {
    throw new Error(owner.error.message);
  }
  const definitions = await loadDefinitions();
  const app = await NestFactory.createApplicationContext(SeedModule, { logger: ['error', 'warn'] });
  try {
    const db = app.get<Database>(DB);
    const orgs = app.get(OrgRepository);
    const agents = app.get(AgentRepository);
    const existingOrg = await orgs.defaultOrg();
    const orgId = existingOrg?.id ?? orgIdOf(randomUUID());
    await db.transaction(async (tx) => {
      await orgs.ensureOrg(tx, orgId, DEFAULT_ORG_NAME);
      await orgs.ensurePerson(tx, { id: owner.value.personId, orgId, displayName: OWNER_DISPLAY_NAME });
      await orgs.ensureIdentity(tx, {
        personId: owner.value.personId,
        provider: DISCORD_SOURCE,
        externalId: owner.value.discordUserId,
      });
    });
    report(`org: ${orgId}`);
    report(`owner person_id: ${owner.value.personId}`);
    for (const definition of definitions) {
      report(describeAgentSeed(definition.slug, await seedAgent(db, agents, orgId, definition)));
    }
    await seedRoutines(app.get(RoutineImportService), orgId, owner.value.personId);
    const defaultAgent = await agents.findBySlug(orgId, DEFAULT_AGENT_SLUG);
    if (defaultAgent === null) {
      report(`memory skipped: no agent with slug ${DEFAULT_AGENT_SLUG}`);
    } else {
      const created = await seedBaselineMemory(db, orgId, defaultAgent.id, owner.value.personId);
      for (const file of BASELINE_MEMORY) {
        report(describeSeeded(file, created));
      }
    }
  } finally {
    await app.close();
  }
};

void main();
