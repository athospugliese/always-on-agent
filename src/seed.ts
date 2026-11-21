import './core/agent/tracing-bootstrap';
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AgentDirectory } from './core/agents/agent.directory';
import { AgentImportService } from './core/agents/agent-import.service';
import { AgentsModule } from './core/agents/agents.module';
import { describeAgentImportError } from './core/agents/agents.errors';
import { ConfigModule } from './core/config/config.module';
import { DB, type Database, DbModule } from './core/db/db.module';
import { memory } from './core/db/schema';
import { MemoryRepository } from './core/memory/memory.repository';
import { PersonTimezoneService } from './core/memory/person-timezone.service';
import { OrgRepository } from './core/org/org.repository';
import { RegistriesModule } from './core/registries.module';
import { RoutineImportService } from './core/routines/routine-import.service';
import { RoutineRepository } from './core/routines/routine.repository';
import { orgIdOf, type AgentId, type OrgId, type PersonId } from './core/shared/ids';
import { DISCORD_SOURCE } from './features/discord/discord.core';
import {
  AGENTS_DIRECTORY,
  BASELINE_MEMORY,
  DEFAULT_ORG_NAME,
  describeAgentSeed,
  describeAgentWithoutFile,
  describeSeeded,
  OWNER_DISPLAY_NAME,
  ROUTINES_DIRECTORY,
  resolveAgentSlug,
  resolveOwner,
} from './seed.core';
import { ToolSlicesModule } from './tool-slices.module';

@Module({
  imports: [ConfigModule, DbModule, RegistriesModule, AgentsModule, ToolSlicesModule],
  providers: [OrgRepository, RoutineRepository, RoutineImportService, MemoryRepository, PersonTimezoneService],
})
class SeedModule {}

const report = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const markdownFilesIn = async (directory: string): Promise<ReadonlyArray<string>> => {
  try {
    return (await readdir(directory)).filter((name) => name.endsWith('.md')).sort();
  } catch {
    return [];
  }
};

const seedAgents = async (importer: AgentImportService, orgId: OrgId): Promise<ReadonlyArray<string>> => {
  const failures: string[] = [];
  const declaredSlugs: string[] = [];
  for (const file of await markdownFilesIn(AGENTS_DIRECTORY)) {
    const raw = await readFile(join(AGENTS_DIRECTORY, file), 'utf8');
    const imported = await importer.importFile(raw, orgId);
    if (!imported.ok) {
      failures.push(`${file}: ${describeAgentImportError(imported.error)}`);
      if (imported.error.kind === 'agentArchived') {
        declaredSlugs.push(imported.error.slug);
      }
      continue;
    }
    for (const warning of imported.value.warnings) {
      report(`${file}: aviso: ${warning}`);
    }
    report(describeAgentSeed(imported.value));
    declaredSlugs.push(imported.value.slug);
  }
  for (const slug of await importer.withoutFile(orgId, declaredSlugs)) {
    report(describeAgentWithoutFile(slug));
  }
  return failures;
};

const seedRoutines = async (
  importer: RoutineImportService,
  orgId: OrgId,
  ownerPersonId: PersonId,
): Promise<ReadonlyArray<string>> => {
  const failures: string[] = [];
  for (const file of await markdownFilesIn(ROUTINES_DIRECTORY)) {
    const raw = await readFile(join(ROUTINES_DIRECTORY, file), 'utf8');
    const imported = await importer.importFile(raw, orgId, ownerPersonId, new Date());
    if (imported.ok) {
      report(`routine ${imported.value.slug}: ${imported.value.outcome}`);
    } else {
      failures.push(`${file}: ${imported.error}`);
    }
  }
  return failures;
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
  const app = await NestFactory.createApplicationContext(SeedModule, { logger: ['error', 'warn'] });
  try {
    const db = app.get<Database>(DB);
    const orgs = app.get(OrgRepository);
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
    const failures = [
      ...(await seedAgents(app.get(AgentImportService), orgId)),
      ...(await seedRoutines(app.get(RoutineImportService), orgId, owner.value.personId)),
    ];
    const memoryAgentSlug = resolveAgentSlug(process.env, process.argv);
    const defaultAgent = await app.get(AgentDirectory).findBySlug(orgId, memoryAgentSlug);
    if (!defaultAgent.ok) {
      report(`memory skipped: no agent with slug ${memoryAgentSlug}`);
    } else {
      const created = await seedBaselineMemory(db, orgId, defaultAgent.value.id, owner.value.personId);
      for (const file of BASELINE_MEMORY) {
        report(describeSeeded(file, created));
      }
    }
    if (failures.length > 0) {
      throw new Error(`seed finished with errors:\n${failures.join('\n')}`);
    }
  } finally {
    await app.close();
  }
};

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
