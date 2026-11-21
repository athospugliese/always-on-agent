import { Module } from '@nestjs/common';
import { AgentImportService } from './agent-import.service';
import { AgentLifecycleService } from './agent-lifecycle.service';
import { AgentDirectory } from './agent.directory';
import { AgentRepository } from './agent.repository';

@Module({
  providers: [AgentRepository, AgentDirectory, AgentImportService, AgentLifecycleService],
  exports: [AgentRepository, AgentDirectory, AgentImportService, AgentLifecycleService],
})
export class AgentsModule {}
