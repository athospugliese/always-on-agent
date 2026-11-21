import { Inject, Injectable } from '@nestjs/common';
import { and, eq, ne, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { agents, orgs } from '../db/schema';
import type { Controls, ControlFlag } from './controls.core';
import type { AgentId, OrgId, PersonId } from '../shared/ids';

export type AgentControlState = Readonly<{ paused: boolean; changedAt: Date }>;

@Injectable()
export class ControlRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async controlsFor(orgId: OrgId, agentId: AgentId): Promise<Controls> {
    const [row] = await this.db
      .select({ orgPaused: orgs.paused, orgReadOnly: orgs.readOnly, agentPaused: agents.paused, agentReadOnly: agents.readOnly })
      .from(agents)
      .innerJoin(orgs, eq(orgs.id, agents.orgId))
      .where(and(eq(agents.id, agentId), eq(orgs.id, orgId)));
    return row ?? { orgPaused: false, orgReadOnly: false, agentPaused: false, agentReadOnly: false };
  }

  async agentControls(): Promise<ReadonlyMap<AgentId, AgentControlState>> {
    const rows = await this.db
      .select({
        id: agents.id,
        agentPaused: agents.paused,
        orgPaused: orgs.paused,
        agentChangedAt: agents.updatedAt,
        orgChangedAt: orgs.controlsChangedAt,
      })
      .from(agents)
      .innerJoin(orgs, eq(orgs.id, agents.orgId))
      .where(eq(agents.status, 'active'));
    return new Map(
      rows.map((row) => [
        row.id,
        {
          paused: row.agentPaused || row.orgPaused,
          changedAt: new Date(Math.max(row.agentChangedAt.getTime(), row.orgChangedAt?.getTime() ?? 0)),
        },
      ]),
    );
  }

  async setOrgFlag(executor: Executor, orgId: OrgId, flag: ControlFlag, value: boolean, personId: PersonId | null): Promise<boolean> {
    const column = flag === 'paused' ? orgs.paused : orgs.readOnly;
    const updated = await executor
      .update(orgs)
      .set({ [flag === 'paused' ? 'paused' : 'readOnly']: value, controlsChangedAt: sql`now()`, controlsChangedBy: personId })
      .where(and(eq(orgs.id, orgId), ne(column, value)))
      .returning({ id: orgs.id });
    return updated.length > 0;
  }

  async setAgentFlag(executor: Executor, agentId: AgentId, flag: ControlFlag, value: boolean): Promise<boolean> {
    const column = flag === 'paused' ? agents.paused : agents.readOnly;
    const updated = await executor
      .update(agents)
      .set({ [flag === 'paused' ? 'paused' : 'readOnly']: value, updatedAt: sql`now()` })
      .where(and(eq(agents.id, agentId), ne(column, value)))
      .returning({ id: agents.id });
    return updated.length > 0;
  }
}
