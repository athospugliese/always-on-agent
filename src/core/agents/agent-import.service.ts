import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DB, type Database, type Executor } from '../db/db.module';
import { agentIdOf, agentVersionIdOf, conversationIdOf, type OrgId } from '../shared/ids';
import { err, ok, type Result } from '../shared/result';
import { ToolRegistry } from '../tools/tool.registry';
import { checkAgentTools, describeMissingReplyTool, REPLY_TOOL_NAME } from '../tools/tools.core';
import {
  parseAgentDefinition,
  planAgentImport,
  slugsWithoutFile,
  type AgentImportPlan,
} from './agent-definition.core';
import { AgentRepository } from './agent.repository';
import type { AgentImportError } from './agents.errors';

export type AgentImportOutcome = 'created' | 'newVersion' | 'identityUpdated' | 'unchanged';

export type AgentImportResult = Readonly<{
  slug: string;
  outcome: AgentImportOutcome;
  version: number;
  warnings: ReadonlyArray<string>;
}>;

@Injectable()
export class AgentImportService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly repository: AgentRepository,
    private readonly tools: ToolRegistry,
  ) {}

  async importFile(raw: string, orgId: OrgId): Promise<Result<AgentImportResult, AgentImportError>> {
    const definition = parseAgentDefinition(raw);
    if (!definition.ok) {
      return err({ kind: 'definition', error: definition.error });
    }
    const checked = checkAgentTools(
      definition.value.toolNames,
      definition.value.toolConfig,
      this.tools.all(),
      REPLY_TOOL_NAME,
    );
    if (!checked.ok) {
      return err({ kind: 'tools', error: checked.error });
    }
    const warnings = checked.value.missingReply ? [describeMissingReplyTool(REPLY_TOOL_NAME)] : [];
    const { slug } = definition.value;
    return this.db.transaction(async (tx) => {
      const plan = planAgentImport(definition.value, orgId, await this.repository.snapshotForImport(tx, orgId, slug), {
        agentId: agentIdOf(randomUUID()),
        versionId: agentVersionIdOf(randomUUID()),
        homeConversationId: conversationIdOf(randomUUID()),
      });
      if (!plan.ok) {
        return plan;
      }
      const outcome = await this.apply(tx, plan.value);
      return ok({ slug, outcome, version: plan.value.version, warnings });
    });
  }

  async withoutFile(orgId: OrgId, importedSlugs: ReadonlyArray<string>): Promise<ReadonlyArray<string>> {
    return slugsWithoutFile(await this.repository.slugsInCatalog(orgId), importedSlugs);
  }

  private async apply(executor: Executor, plan: AgentImportPlan): Promise<AgentImportOutcome> {
    switch (plan.kind) {
      case 'create':
        await this.repository.insertAgent(executor, plan.agent, plan.versionId);
        return 'created';
      case 'newVersion':
        await this.repository.insertVersion(executor, plan.agentId, plan.versionId, plan.version, plan.definition);
        await this.repository.setActiveVersion(executor, plan.agentId, plan.versionId);
        await this.repository.updateIdentity(executor, plan.agentId, plan.appearance);
        return 'newVersion';
      case 'updateIdentity':
        await this.repository.updateIdentity(executor, plan.agentId, plan.appearance);
        return 'identityUpdated';
      case 'unchanged':
        return 'unchanged';
    }
  }
}
