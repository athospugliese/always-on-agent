import { Inject, Injectable } from '@nestjs/common';
import { and, eq, ne, or, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { agents, orgs } from '../db/schema';
import type { Controls, ControlFlag } from './controls.core';

@Injectable()
export class ControlRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async controlsFor(orgId: string, agentId: string): Promise<Controls> {
    const [row] = await this.db
      .select({ orgPaused: orgs.paused, orgReadOnly: orgs.readOnly, agentPaused: agents.paused, agentReadOnly: agents.readOnly })
      .from(agents)
      .innerJoin(orgs, eq(orgs.id, agents.orgId))
      .where(and(eq(agents.id, agentId), eq(orgs.id, orgId)));
    return row ?? { orgPaused: false, orgReadOnly: false, agentPaused: false, agentReadOnly: false };
  }

  async pausedAgentIds(): Promise<ReadonlySet<string>> {
    const rows = await this.db
      .select({ id: agents.id })
      .from(agents)
      .innerJoin(orgs, eq(orgs.id, agents.orgId))
      .where(or(eq(agents.paused, true), eq(orgs.paused, true)));
    return new Set(rows.map((row) => row.id));
  }

  async setOrgFlag(executor: Executor, orgId: string, flag: ControlFlag, value: boolean, personId: string | null): Promise<boolean> {
    const column = flag === 'paused' ? orgs.paused : orgs.readOnly;
    const updated = await executor
      .update(orgs)
      .set({ [flag === 'paused' ? 'paused' : 'readOnly']: value, controlsChangedAt: sql`now()`, controlsChangedBy: personId })
      .where(and(eq(orgs.id, orgId), ne(column, value)))
      .returning({ id: orgs.id });
    return updated.length > 0;
  }

  async setAgentFlag(executor: Executor, agentId: string, flag: ControlFlag, value: boolean): Promise<boolean> {
    const column = flag === 'paused' ? agents.paused : agents.readOnly;
    const updated = await executor
      .update(agents)
      .set({ [flag === 'paused' ? 'paused' : 'readOnly']: value, updatedAt: sql`now()` })
      .where(and(eq(agents.id, agentId), ne(column, value)))
      .returning({ id: agents.id });
    return updated.length > 0;
  }
}
