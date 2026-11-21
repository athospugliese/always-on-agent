import { Injectable } from '@nestjs/common';
import type { OrgId } from '../shared/ids';
import { err, ok, type Result } from '../shared/result';
import { AgentRepository } from './agent.repository';
import type { AgentStatus } from './agents.core';
import type { AgentLookupError } from './agents.errors';

export type AgentStatusChange = Readonly<{ slug: string; from: AgentStatus; to: AgentStatus }>;

@Injectable()
export class AgentLifecycleService {
  constructor(private readonly repository: AgentRepository) {}

  async setStatus(
    orgId: OrgId,
    slug: string,
    target: AgentStatus,
    now: Date,
  ): Promise<Result<AgentStatusChange, AgentLookupError>> {
    const identity = await this.repository.findBySlug(orgId, slug);
    if (identity === null) {
      return err({ kind: 'slugNotFound', slug });
    }
    if (identity.status !== target) {
      await this.repository.setStatus(identity.id, target, now);
    }
    return ok({ slug, from: identity.status, to: target });
  }
}
