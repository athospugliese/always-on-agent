import { Module } from '@nestjs/common';
import { AgentImportService } from './agent-import.service';
import { AgentDirectory } from './agent.directory';
import { AgentRepository } from './agent.repository';

@Module({
  providers: [AgentRepository, AgentDirectory, AgentImportService],
  exports: [AgentRepository, AgentDirectory, AgentImportService],
})
export class AgentsModule {}
