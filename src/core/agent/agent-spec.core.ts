import { modelNameFor, type ModelAlias, type ModelNames, type ResolvedAgent } from '../agents/agents.core';
import type { RoutineScope } from '../routines/routine.core';
import { ok, type Result } from '../shared/result';
import type { ToolDefinition } from '../tools/tool.types';
import {
  checkAgentTools,
  REPLY_TOOL_NAME,
  toolInstructionSections,
  withConfigDescriptions,
  withoutWrites,
} from '../tools/tools.core';
import type { AgentToolsError } from '../tools/tools.errors';
import { buildInstructions } from './agent.core';
import { resolveAgentLimits, type AgentLimits } from '../agents/agent-limits.core';

export type AgentSpecConfig = Readonly<{
  modelNames: ModelNames;
  readOnly: boolean;
  routineScope: RoutineScope | null;
  defaultLimits: AgentLimits;
}>;

export type AgentSpec = Readonly<{
  name: string;
  instructions: string;
  model: Readonly<{ alias: ModelAlias; name: string }>;
  tools: ReadonlyArray<ToolDefinition>;
  toolConfig: Readonly<Record<string, unknown>>;
  routineScope: RoutineScope | null;
  limits: AgentLimits;
}>;

export const buildAgentSpec = (
  resolved: ResolvedAgent,
  definitions: ReadonlyArray<ToolDefinition>,
  config: AgentSpecConfig,
): Result<AgentSpec, AgentToolsError> => {
  const { identity, version } = resolved;
  const checked = checkAgentTools(version.toolNames, version.toolConfig, definitions, REPLY_TOOL_NAME);
  if (!checked.ok) {
    return checked;
  }
  const described = withConfigDescriptions(checked.value.tools, version.toolConfig);
  const tools = config.readOnly ? withoutWrites(described) : described;
  return ok({
    name: identity.slug,
    instructions: buildInstructions(version.instructions, toolInstructionSections(tools)),
    model: { alias: version.model, name: modelNameFor(version.model, config.modelNames) },
    tools,
    toolConfig: version.toolConfig,
    routineScope: config.routineScope,
    limits: resolveAgentLimits(version.limits, config.defaultLimits),
  });
};
