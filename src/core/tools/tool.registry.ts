import { Injectable } from '@nestjs/common';
import type { Result } from '../shared/result';
import type { ToolDefinition } from './tool.types';
import { selectTools } from './tools.core';
import type { ToolSelectionError } from './tools.errors';

@Injectable()
export class ToolRegistry {
  private readonly definitions = new Map<string, ToolDefinition>();

  register(...definitions: ReadonlyArray<ToolDefinition>): void {
    for (const definition of definitions) {
      if (this.definitions.has(definition.name)) {
        throw new Error(`Tool already registered: ${definition.name}`);
      }
      this.definitions.set(definition.name, definition);
    }
  }

  select(names: ReadonlyArray<string>): Result<ReadonlyArray<ToolDefinition>, ToolSelectionError> {
    return selectTools(this.all(), names);
  }

  find(name: string): ToolDefinition | undefined {
    return this.definitions.get(name);
  }

  all(): ReadonlyArray<ToolDefinition> {
    return [...this.definitions.values()];
  }
}
