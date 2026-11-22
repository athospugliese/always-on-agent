import type { ToolDefinition } from '../tool.types';
import { memoryReadTool, memorySearchTool, memoryWriteTool } from './memory.tools';
import { sessionReadTool } from './session.tools';
import { sendTool } from './send.tool';

export const BUILTIN_TOOLS: ReadonlyArray<ToolDefinition> = [
  sendTool,
  memoryReadTool,
  memorySearchTool,
  memoryWriteTool,
  sessionReadTool,
];
