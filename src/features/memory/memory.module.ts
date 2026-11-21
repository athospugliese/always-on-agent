import { Module, type OnModuleInit } from '@nestjs/common';
import { ToolRegistry } from '../../core/tools/tool.registry';
import { MEMORY_TOOLS } from './memory.tools';

@Module({})
export class MemoryModule implements OnModuleInit {
  constructor(private readonly tools: ToolRegistry) {}

  onModuleInit(): void {
    this.tools.register(...MEMORY_TOOLS);
  }
}
