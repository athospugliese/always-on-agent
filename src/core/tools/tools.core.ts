import type { InstructionSection } from '../agent/agent.core';
import type { AgentVersion } from '../agents/agents.core';
import type { ApprovalRequest } from '../approval/approval.core';
import { err, ok, type Result } from '../shared/result';
import type { ToolDefinition } from './tool.types';
import { describeAgentToolsError, type AgentToolsError, type ToolSelectionError } from './tools.errors';

export type AgentToolsCheck = Readonly<{ tools: ReadonlyArray<ToolDefinition>; missingReply: boolean }>;

export const REPLY_TOOL_NAME = 'send';

export const TOOL_NOT_SELECTED = 'a tool não está na lista de tools do agente.';

export const describeMissingReplyTool = (replyToolName: string): string =>
  `O agente não tem a tool ${replyToolName} e não consegue responder a ninguém.`;

const byName = (left: ToolDefinition, right: ToolDefinition): number => {
  if (left.name === right.name) {
    return 0;
  }
  return left.name < right.name ? -1 : 1;
};

export const selectTools = (
  all: ReadonlyArray<ToolDefinition>,
  names: ReadonlyArray<string>,
): Result<ReadonlyArray<ToolDefinition>, ToolSelectionError> => {
  const wanted = [...new Set(names)];
  const unknown = wanted.filter((name) => !all.some((definition) => definition.name === name));
  if (unknown.length > 0) {
    return err({ kind: 'unknownTools', toolNames: unknown });
  }
  return ok(all.filter((definition) => wanted.includes(definition.name)).sort(byName));
};

export const withoutWrites = (definitions: ReadonlyArray<ToolDefinition>): ReadonlyArray<ToolDefinition> =>
  definitions.filter((definition) => definition.toolClass === 'read' || definition.keptInReadOnly);

export const toolInstructionSections = (definitions: ReadonlyArray<ToolDefinition>): ReadonlyArray<InstructionSection> =>
  definitions.map((definition) => ({ name: definition.name, instructions: definition.instructions }));

const configOf = (toolConfig: AgentVersion['toolConfig'], toolName: string): unknown =>
  Object.hasOwn(toolConfig, toolName) ? toolConfig[toolName] : undefined;

const firstConfigError = (
  selected: ReadonlyArray<ToolDefinition>,
  toolConfig: AgentVersion['toolConfig'],
): AgentToolsError | null => {
  const stray = Object.keys(toolConfig)
    .sort()
    .find((toolName) => !selected.some((definition) => definition.name === toolName));
  if (stray !== undefined) {
    return { kind: 'invalidToolConfig', toolName: stray, reason: TOOL_NOT_SELECTED };
  }
  for (const definition of selected) {
    const checked = definition.checkConfig(configOf(toolConfig, definition.name));
    if (!checked.ok) {
      return { kind: 'invalidToolConfig', toolName: definition.name, reason: checked.error };
    }
  }
  return null;
};

export const checkAgentTools = (
  toolNames: ReadonlyArray<string>,
  toolConfig: AgentVersion['toolConfig'],
  all: ReadonlyArray<ToolDefinition>,
  replyToolName: string,
): Result<AgentToolsCheck, AgentToolsError> => {
  const selected = selectTools(all, toolNames);
  if (!selected.ok) {
    return selected;
  }
  const configError = firstConfigError(selected.value, toolConfig);
  if (configError !== null) {
    return err(configError);
  }
  return ok({ tools: selected.value, missingReply: !toolNames.includes(replyToolName) });
};

export const withConfigDescriptions = (
  definitions: ReadonlyArray<ToolDefinition>,
  toolConfig: AgentVersion['toolConfig'],
): ReadonlyArray<ToolDefinition> =>
  definitions.map((definition) => {
    const description = definition.descriptionFor(configOf(toolConfig, definition.name));
    return description === definition.description || definition.tool.type !== 'function'
      ? definition
      : { ...definition, description, tool: { ...definition.tool, description } };
  });

export type AgentToolsFinding = Readonly<{ level: 'error' | 'warning'; message: string }>;

export const agentToolsFinding = (
  toolNames: ReadonlyArray<string>,
  toolConfig: AgentVersion['toolConfig'],
  all: ReadonlyArray<ToolDefinition>,
  replyToolName: string,
): AgentToolsFinding | null => {
  const checked = checkAgentTools(toolNames, toolConfig, all, replyToolName);
  if (!checked.ok) {
    return { level: 'error', message: describeAgentToolsError(checked.error) };
  }
  return checked.value.missingReply ? { level: 'warning', message: describeMissingReplyTool(replyToolName) } : null;
};

export const describeApprovalWith = (definition: ToolDefinition | undefined, request: ApprovalRequest): string =>
  definition?.describeApproval(request.arguments) ??
  `Executar **${request.toolName}** com:\n\`\`\`json\n${JSON.stringify(request.arguments, null, 2)}\n\`\`\``;
