import { Injectable } from '@nestjs/common';
import type { Tool } from '@openai/agents';
import type { AgentRunContext, SerializableRunContext } from '../agent/run-context';

export type AgentTool = Tool<SerializableRunContext>;

export type ToolContribution = Readonly<{
  name: string;
  instructions: string;
  tools: ReadonlyArray<AgentTool>;
  readTools?: ReadonlyArray<string>;
  replyTools?: ReadonlyArray<string>;
  destinations?: Readonly<Record<string, DestinationOf>>;
}>;

export type DestinationOf = (args: unknown, context: AgentRunContext) => string | null;

export const isWriteTool = (contribution: ToolContribution, toolName: string): boolean =>
  !(contribution.readTools ?? []).includes(toolName);

export const withoutWrites = (contributions: ReadonlyArray<ToolContribution>): ReadonlyArray<ToolContribution> =>
  contributions.flatMap((contribution) => {
    const tools = contribution.tools.filter(
      (tool) => !isWriteTool(contribution, tool.name) || (contribution.replyTools ?? []).includes(tool.name),
    );
    return tools.length === 0 ? [] : [{ ...contribution, tools }];
  });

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

  select(toolNames: ReadonlyArray<string>): ReadonlyArray<ToolContribution> {
    const wanted = new Set(toolNames);
    return this.list().flatMap((contribution) => {
      const tools = contribution.tools.filter((tool) => wanted.has(tool.name));
      return tools.length === 0 ? [] : [{ ...contribution, tools }];
    });
  }

  knownToolNames(): ReadonlyArray<string> {
    return this.list()
      .flatMap((contribution) => contribution.tools.map((tool) => tool.name))
      .sort();
  }
}
