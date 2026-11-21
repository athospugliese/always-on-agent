import { Module, type OnModuleInit } from '@nestjs/common';
import { ToolRegistry } from '../../core/registry/tool.registry';
import { MEMORY_INSTRUCTIONS } from './memory.prompt';
import { memoryListTool, memoryReadTool, memoryWriteTool } from './memory.tools';

@Module({})
export class MemoryModule implements OnModuleInit {
  constructor(private readonly tools: ToolRegistry) {}

  onModuleInit(): void {
    this.tools.register({
      name: 'memory',
      instructions: MEMORY_INSTRUCTIONS,
      tools: [memoryReadTool.tool, memoryListTool.tool, memoryWriteTool.tool],
      readTools: [memoryReadTool.name, memoryListTool.name],
    });
  }
}
