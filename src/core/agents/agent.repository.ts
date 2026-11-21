import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { agentActiveVersions, agentVersions, agents } from '../db/schema';
import { err, ok, type Result } from '../shared/result';
import { isAgentStatus, type AgentCard, type AgentIdentity, type AgentVersion, type ModelAlias, type ResolvedAgent } from './agents.core';
import type { AgentLookupError } from './agents.errors';
import type { AgentId, AgentVersionId, ConversationId, OrgId } from '../shared/ids';

type AgentRow = typeof agents.$inferSelect;
type VersionRow = typeof agentVersions.$inferSelect;

const toIdentity = (row: AgentRow): AgentIdentity => ({
  id: row.id,
  orgId: row.orgId,
  slug: row.slug,
  displayName: row.displayName,
  avatarUrl: row.avatarUrl,
  homeConversationId: row.homeConversationId,
  status: isAgentStatus(row.status) ? row.status : 'disabled',
});

const inactiveError = (identity: AgentIdentity): AgentLookupError | null => {
  switch (identity.status) {
    case 'active':
      return null;
    case 'disabled':
      return { kind: 'agentDisabled', slug: identity.slug };
    case 'archived':
      return { kind: 'agentArchived', slug: identity.slug };
  }
};

const toVersion = (row: VersionRow): AgentVersion => ({
  id: row.id,
  agentId: row.agentId,
  version: row.version,
  description: row.description,
  instructions: row.instructions,
  model: row.model as ModelAlias,
  toolNames: row.toolNames,
  toolConfig: row.toolConfig as Readonly<Record<string, unknown>>,
});

export type NewAgentVersion = Readonly<{
  description: string;
  instructions: string;
  model: ModelAlias;
  toolNames: ReadonlyArray<string>;
  toolConfig: Readonly<Record<string, unknown>>;
}>;

export type NewAgent = Readonly<{
  id: AgentId;
  orgId: OrgId;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  homeConversationId: ConversationId;
  version: NewAgentVersion;
}>;

@Injectable()
export class AgentRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async listCards(orgId: OrgId): Promise<ReadonlyArray<AgentCard>> {
    return this.db
      .select({
        id: agents.id,
        orgId: agents.orgId,
        slug: agents.slug,
        displayName: agents.displayName,
        description: agentVersions.description,
      })
      .from(agents)
      .innerJoin(agentActiveVersions, eq(agentActiveVersions.agentId, agents.id))
      .innerJoin(agentVersions, eq(agentVersions.id, agentActiveVersions.agentVersionId))
      .where(and(eq(agents.orgId, orgId), eq(agents.status, 'active')))
      .orderBy(asc(agents.slug));
  }

  async listActiveVersions(): Promise<ReadonlyArray<ResolvedAgent>> {
    const rows = await this.db
      .select({ agent: agents, version: agentVersions })
      .from(agents)
      .innerJoin(agentActiveVersions, eq(agentActiveVersions.agentId, agents.id))
      .innerJoin(agentVersions, eq(agentVersions.id, agentActiveVersions.agentVersionId))
      .where(eq(agents.status, 'active'))
      .orderBy(asc(agents.slug));
    return rows.map((row) => ({ identity: toIdentity(row.agent), version: toVersion(row.version) }));
  }

  async findBySlug(orgId: OrgId, slug: string): Promise<AgentIdentity | null> {
    const [row] = await this.db
      .select()
      .from(agents)
      .where(and(eq(agents.orgId, orgId), eq(agents.slug, slug)))
      .limit(1);
    return row === undefined ? null : toIdentity(row);
  }

  async resolve(agentId: AgentId): Promise<Result<ResolvedAgent, AgentLookupError>> {
    const [row] = await this.db
      .select({ agent: agents, version: agentVersions })
      .from(agents)
      .leftJoin(agentActiveVersions, eq(agentActiveVersions.agentId, agents.id))
      .leftJoin(agentVersions, eq(agentVersions.id, agentActiveVersions.agentVersionId))
      .where(eq(agents.id, agentId))
      .limit(1);
    if (row === undefined) {
      return err({ kind: 'agentNotFound', agentId });
    }
    const identity = toIdentity(row.agent);
    const inactive = inactiveError(identity);
    if (inactive !== null) {
      return err(inactive);
    }
    if (row.version === null) {
      return err({ kind: 'noActiveVersion', slug: identity.slug });
    }
    return ok({ identity, version: toVersion(row.version) });
  }

  async resolveVersion(
    agentId: AgentId,
    agentVersionId: AgentVersionId,
  ): Promise<Result<ResolvedAgent, AgentLookupError>> {
    const [row] = await this.db
      .select({ agent: agents, version: agentVersions })
      .from(agentVersions)
      .innerJoin(agents, eq(agents.id, agentVersions.agentId))
      .where(and(eq(agentVersions.id, agentVersionId), eq(agentVersions.agentId, agentId)))
      .limit(1);
    if (row === undefined) {
      return err({ kind: 'versionGone', agentVersionId });
    }
    const identity = toIdentity(row.agent);
    const inactive = inactiveError(identity);
    return inactive === null ? ok({ identity, version: toVersion(row.version) }) : err(inactive);
  }

  async insertAgent(executor: Executor, agent: NewAgent, versionId: AgentVersionId): Promise<AgentIdentity> {
    const [inserted] = await executor
      .insert(agents)
      .values({
        id: agent.id,
        orgId: agent.orgId,
        slug: agent.slug,
        displayName: agent.displayName,
        avatarUrl: agent.avatarUrl,
        homeConversationId: agent.homeConversationId,
      })
      .returning();
    if (inserted === undefined) {
      throw new Error(`Could not insert agent ${agent.slug}`);
    }
    await this.insertVersion(executor, agent.id, versionId, 1, agent.version);
    await executor
      .insert(agentActiveVersions)
      .values({ agentId: agent.id, agentVersionId: versionId });
    return toIdentity(inserted);
  }

  async nextVersionNumber(agentId: AgentId): Promise<number> {
    const rows = await this.db
      .select({ version: agentVersions.version })
      .from(agentVersions)
      .where(eq(agentVersions.agentId, agentId));
    return rows.reduce((highest, row) => Math.max(highest, row.version), 0) + 1;
  }

  async insertVersion(
    executor: Executor,
    agentId: AgentId,
    versionId: AgentVersionId,
    version: number,
    definition: NewAgentVersion,
  ): Promise<void> {
    await executor.insert(agentVersions).values({
      id: versionId,
      agentId,
      version,
      description: definition.description,
      instructions: definition.instructions,
      model: definition.model,
      toolNames: [...definition.toolNames],
      toolConfig: definition.toolConfig,
    });
  }

  async setActiveVersion(executor: Executor, agentId: AgentId, agentVersionId: AgentVersionId): Promise<void> {
    await executor
      .insert(agentActiveVersions)
      .values({ agentId, agentVersionId })
      .onConflictDoUpdate({ target: agentActiveVersions.agentId, set: { agentVersionId } });
  }

  async updateIdentity(
    executor: Executor,
    agentId: AgentId,
    fields: Readonly<{ displayName: string; avatarUrl: string | null }>,
  ): Promise<void> {
    await executor.update(agents).set(fields).where(eq(agents.id, agentId));
  }
}
