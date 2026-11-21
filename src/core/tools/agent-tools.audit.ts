import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { AgentRepository } from '../agents/agent.repository';
import { ToolRegistry } from './tool.registry';
import { agentToolsFinding, REPLY_TOOL_NAME } from './tools.core';

@Injectable()
export class AgentToolsAudit implements OnApplicationBootstrap {
  private readonly logger = new Logger(AgentToolsAudit.name);

  constructor(
    private readonly agents: AgentRepository,
    private readonly tools: ToolRegistry,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.audit();
    } catch (error: unknown) {
      this.logger.error('agent tools audit failed', error instanceof Error ? error.stack : error);
    }
  }

  private async audit(): Promise<void> {
    const catalog = this.tools.all();
    for (const { identity, version } of await this.agents.listActiveVersions()) {
      const finding = agentToolsFinding(version.toolNames, version.toolConfig, catalog, REPLY_TOOL_NAME);
      if (finding === null) {
        continue;
      }
      const line = `agent ${identity.slug} version=${String(version.version)}: ${finding.message}`;
      if (finding.level === 'error') {
        this.logger.error(line);
      } else {
        this.logger.warn(line);
      }
    }
  }
}
