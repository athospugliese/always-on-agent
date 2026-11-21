import { Injectable } from '@nestjs/common';
import { err, ok, type Result } from '../shared/result';
import type { AgentId, AgentVersionId, OrgId } from '../shared/ids';
import { AgentRepository } from './agent.repository';
import type { AgentCard, AgentIdentity, ResolvedAgent } from './agents.core';
import type { AgentLookupError } from './agents.errors';

@Injectable()
export class AgentDirectory {
  constructor(private readonly repository: AgentRepository) {}

  resolve(agentId: AgentId): Promise<Result<ResolvedAgent, AgentLookupError>> {
    return this.repository.resolve(agentId);
  }

  resolveVersion(agentId: AgentId, agentVersionId: AgentVersionId): Promise<Result<ResolvedAgent, AgentLookupError>> {
    return this.repository.resolveVersion(agentId, agentVersionId);
  }

  listActive(orgId: OrgId): Promise<ReadonlyArray<AgentCard>> {
    return this.repository.listCards(orgId);
  }

  async findBySlug(orgId: OrgId, slug: string): Promise<Result<AgentIdentity, AgentLookupError>> {
    const identity = await this.repository.findBySlug(orgId, slug);
    return identity === null ? err({ kind: 'slugNotFound', slug }) : ok(identity);
  }
}
