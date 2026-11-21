import { Module } from '@nestjs/common';
import { AgentToolsAudit } from './agent-tools.audit';
import { AgentRepository } from './agent.repository';

@Module({ providers: [AgentRepository, AgentToolsAudit] })
export class AgentsAuditModule {}
