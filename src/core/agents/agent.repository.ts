import { Inject, Injectable } from '@nestjs/common';
import { parseVersionLimits } from './agent-limits.core';
import { and, asc, eq, inArray, max } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { agentActiveVersions, agentVersions, agents } from '../db/schema';
import { err, ok, type Result } from '../shared/result';
import {
  isAgentStatus,
  type AgentAppearance,
  type AgentCard,
  type AgentIdentity,
  type AgentStatus,
  type AgentVersion,
  type ModelAlias,
  type NewAgent,
  type NewAgentVersion,
  type ResolvedAgent,
} from './agents.core';
import type { AgentLookupError } from './agents.errors';
import type { AgentId, AgentVersionId, OrgId } from '../shared/ids';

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
  limits: parseVersionLimits(row.limits),
});

export type AgentImportSnapshot = Readonly<{
  identity: AgentIdentity;
  activeVersion: AgentVersion | null;
  latestVersionNumber: number;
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

  async insertAgent(executor: Executor, agent: NewAgent, versionId: AgentVersionId): Promise<void> {
    await executor.insert(agents).values({
      id: agent.id,
      orgId: agent.orgId,
      slug: agent.slug,
      displayName: agent.displayName,
      avatarUrl: agent.avatarUrl,
      homeConversationId: agent.homeConversationId,
    });
    await this.insertVersion(executor, agent.id, versionId, 1, agent.version);
    await executor.insert(agentActiveVersions).values({ agentId: agent.id, agentVersionId: versionId });
  }

  async snapshotForImport(executor: Executor, orgId: OrgId, slug: string): Promise<AgentImportSnapshot | null> {
    const [agent] = await executor
      .select()
      .from(agents)
      .where(and(eq(agents.orgId, orgId), eq(agents.slug, slug)))
      .for('update');
    if (agent === undefined) {
      return null;
    }
    const [active] = await executor
      .select({ version: agentVersions })
      .from(agentActiveVersions)
      .innerJoin(agentVersions, eq(agentVersions.id, agentActiveVersions.agentVersionId))
      .where(eq(agentActiveVersions.agentId, agent.id));
    const [latest] = await executor
      .select({ version: max(agentVersions.version) })
      .from(agentVersions)
      .where(eq(agentVersions.agentId, agent.id));
    return {
      identity: toIdentity(agent),
      activeVersion: active === undefined ? null : toVersion(active.version),
      latestVersionNumber: latest?.version ?? 0,
    };
  }

  async slugsInCatalog(orgId: OrgId): Promise<ReadonlyArray<string>> {
    const rows = await this.db
      .select({ slug: agents.slug })
      .from(agents)
      .where(and(eq(agents.orgId, orgId), inArray(agents.status, ['active', 'disabled'])))
      .orderBy(asc(agents.slug));
    return rows.map((row) => row.slug);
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
      limits: definition.limits,
    });
  }

  async setActiveVersion(executor: Executor, agentId: AgentId, agentVersionId: AgentVersionId): Promise<void> {
    await executor
      .insert(agentActiveVersions)
      .values({ agentId, agentVersionId })
      .onConflictDoUpdate({ target: agentActiveVersions.agentId, set: { agentVersionId } });
  }

  async setStatus(executor: Executor, agentId: AgentId, status: AgentStatus, now: Date): Promise<void> {
    await executor.update(agents).set({ status, updatedAt: now }).where(eq(agents.id, agentId));
  }

  async updateIdentity(
    executor: Executor,
    agentId: AgentId,
    appearance: AgentAppearance,
  ): Promise<void> {
    await executor.update(agents).set(appearance).where(eq(agents.id, agentId));
  }
}
