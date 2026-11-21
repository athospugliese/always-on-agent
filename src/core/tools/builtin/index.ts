import type { ToolDefinition } from '../tool.types';
import { memoryListTool, memoryReadTool, memoryWriteTool } from './memory.tools';
import { sendTool } from './send.tool';

export const BUILTIN_TOOLS: ReadonlyArray<ToolDefinition> = [sendTool, memoryReadTool, memoryListTool, memoryWriteTool];
