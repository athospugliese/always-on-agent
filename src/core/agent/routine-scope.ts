import { outsideRoutineScope, type RoutineScope } from '../routines/routine.core';
import type { AgentTool, ToolDefinition } from '../tools/tool.types';
import { runtimeOf } from './run-context';

const scopedTool = (definition: ToolDefinition, scope: RoutineScope): AgentTool => {
  const sdkTool = definition.tool;
  if (sdkTool.type !== 'function' || definition.toolClass === 'read') {
    return sdkTool;
  }
  const needsApproval: typeof sdkTool.needsApproval = async (runContext, input, callId) => {
    if (await sdkTool.needsApproval(runContext, input, callId)) {
      return true;
    }
    const runtime = runtimeOf(runContext);
    const destination = runtime === undefined ? null : definition.destinationOf(input, runtime);
    return outsideRoutineScope({ toolName: definition.name, destination }, scope);
  };
  return { ...sdkTool, needsApproval };
};

export const withRoutineScope = (
  definitions: ReadonlyArray<ToolDefinition>,
  scope: RoutineScope,
): ReadonlyArray<AgentTool> => definitions.map((definition) => scopedTool(definition, scope));
