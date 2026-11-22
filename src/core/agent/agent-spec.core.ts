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
import { buildInstructions, withCommonRules, withPreferences } from './agent.core';
import { resolveAgentLimits, type AgentLimits } from '../agents/agent-limits.core';
import { isDreamTool } from '../memory/dream.core';
import { PREFERENCES_TITLE } from '../memory/memory.core';

export type AgentSpecConfig = Readonly<{
  modelNames: ModelNames;
  readOnly: boolean;
  routineScope: RoutineScope | null;
  defaultLimits: AgentLimits;
  dreaming: boolean;
  preferences: string | null;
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
  const scoped = config.dreaming ? described.filter((definition) => isDreamTool(definition.name, definition.toolClass)) : described;
  const tools = config.readOnly ? withoutWrites(scoped) : scoped;
  return ok({
    name: identity.slug,
    instructions: withPreferences(
      buildInstructions(withCommonRules(version.instructions), toolInstructionSections(tools)),
      config.preferences,
      PREFERENCES_TITLE,
    ),
    model: { alias: version.model, name: modelNameFor(version.model, config.modelNames) },
    tools,
    toolConfig: version.toolConfig,
    routineScope: config.routineScope,
    limits: resolveAgentLimits(version.limits, config.defaultLimits),
  });
};
