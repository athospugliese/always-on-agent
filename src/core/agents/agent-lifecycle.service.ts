import { Inject, Injectable } from '@nestjs/common';
import { DB, type Database } from '../db/db.module';
import type { OrgId } from '../shared/ids';
import { err, ok, type Result } from '../shared/result';
import { AgentRepository } from './agent.repository';
import type { AgentStatus, AgentStatusChange } from './agents.core';
import type { AgentLookupError } from './agents.errors';

@Injectable()
export class AgentLifecycleService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly repository: AgentRepository,
  ) {}

  async setStatus(
    orgId: OrgId,
    slug: string,
    target: AgentStatus,
    now: Date,
  ): Promise<Result<AgentStatusChange, AgentLookupError>> {
    return this.db.transaction(async (tx) => {
      const snapshot = await this.repository.snapshotForImport(tx, orgId, slug);
      if (snapshot === null) {
        return err({ kind: 'slugNotFound', slug });
      }
      const { identity } = snapshot;
      if (identity.status !== target) {
        await this.repository.setStatus(tx, identity.id, target, now);
      }
      return ok({ slug, from: identity.status, to: target });
    });
  }
}
