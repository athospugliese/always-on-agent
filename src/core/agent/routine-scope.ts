import type { ToolContribution } from '../registry/tool.registry';
import { outsideRoutineScope, type RoutineScope } from '../routines/routine.core';
import { runtimeOf } from './run-context';

export const withRoutineScope = (
  contributions: ReadonlyArray<ToolContribution>,
  scope: RoutineScope,
): ReadonlyArray<ToolContribution> =>
  contributions.map((contribution) => {
    const writes = new Set(contribution.writeTools ?? []);
    return {
      ...contribution,
      tools: contribution.tools.map((tool) => {
        if (tool.type !== 'function' || !writes.has(tool.name)) {
          return tool;
        }
        const destinationOf = contribution.destinations?.[tool.name];
        const needsApproval: typeof tool.needsApproval = async (runContext, input, callId) => {
            if (await tool.needsApproval(runContext, input, callId)) {
              return true;
            }
            const runtime = runtimeOf(runContext);
            const destination = runtime === undefined || destinationOf === undefined ? null : destinationOf(input, runtime);
            return outsideRoutineScope({ toolName: tool.name, destination }, scope);
        };
        return { ...tool, needsApproval };
      }),
    };
  });
