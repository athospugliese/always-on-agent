import { Injectable } from '@nestjs/common';
import { err, ok, type Result } from '../shared/result';
import type { AgentId, AgentVersionId, OrgId } from '../shared/ids';
import { ToolRegistry } from '../tools/tool.registry';
import { checkAgentTools, REPLY_TOOL_NAME } from '../tools/tools.core';
import { AgentRepository } from './agent.repository';
import type { AgentCard, AgentIdentity, ResolvedAgent } from './agents.core';
import { misconfiguredAgent, type AgentLookupError } from './agents.errors';

@Injectable()
export class AgentDirectory {
  constructor(
    private readonly repository: AgentRepository,
    private readonly tools: ToolRegistry,
  ) {}

  async resolve(agentId: AgentId): Promise<Result<ResolvedAgent, AgentLookupError>> {
    return this.withKnownTools(await this.repository.resolve(agentId));
  }

  async resolveVersion(
    agentId: AgentId,
    agentVersionId: AgentVersionId,
  ): Promise<Result<ResolvedAgent, AgentLookupError>> {
    return this.withKnownTools(await this.repository.resolveVersion(agentId, agentVersionId));
  }

  listActive(orgId: OrgId): Promise<ReadonlyArray<AgentCard>> {
    return this.repository.listCards(orgId);
  }

  async findBySlug(orgId: OrgId, slug: string): Promise<Result<AgentIdentity, AgentLookupError>> {
    const identity = await this.repository.findBySlug(orgId, slug);
    return identity === null ? err({ kind: 'slugNotFound', slug }) : ok(identity);
  }

  private withKnownTools(lookup: Result<ResolvedAgent, AgentLookupError>): Result<ResolvedAgent, AgentLookupError> {
    if (!lookup.ok) {
      return lookup;
    }
    const { version } = lookup.value;
    const checked = checkAgentTools(version.toolNames, version.toolConfig, this.tools.all(), REPLY_TOOL_NAME);
    return checked.ok ? lookup : err(misconfiguredAgent(lookup.value, checked.error));
  }
}
