import { Injectable } from '@nestjs/common';
import type { Tool } from '@openai/agents';
import type { SerializableRunContext } from '../agent/run-context';

export type AgentTool = Tool<SerializableRunContext>;

export type ToolContribution = Readonly<{
  name: string;
  instructions: string;
  tools: ReadonlyArray<AgentTool>;
}>;

@Injectable()
export class ToolRegistry {
  private readonly contributions: ToolContribution[] = [];

  register(contribution: ToolContribution): void {
    if (this.contributions.some((existing) => existing.name === contribution.name)) {
      throw new Error(`Tool contribution already registered: ${contribution.name}`);
    }
    this.contributions.push(contribution);
  }

  list(): ReadonlyArray<ToolContribution> {
    return [...this.contributions].sort((left, right) => left.name.localeCompare(right.name));
  }
}
