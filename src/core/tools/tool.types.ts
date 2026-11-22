import type { Tool } from '@openai/agents';
import type { z } from 'zod';
import type { SerializableRunContext } from '../agent/run-context';
import type { Result } from '../shared/result';
import type { RunScope, ToolContext, ToolRunContext } from './tool-context.types';

export type AgentTool = Tool<SerializableRunContext>;

export type ToolClass = 'read' | 'stage' | 'external';

export type ToolApproval<Input> = 'never' | 'always' | ((input: Input, scope: RunScope | null) => boolean);

export type ToolParameters<Input> = z.ZodObject & z.ZodType<Input>;

export type ToolOutcome = Result<string, string>;

export type ToolSpecBase<Input, Config> = Readonly<{
  name: string;
  description: string;
  instructions: string;
  parameters: ToolParameters<Input>;
  toolClass: ToolClass;
  approval: ToolApproval<Input>;
  describeApproval?: (input: Input) => string;
  destinationOf?: (input: Input, context: ToolContext<Config>) => string | null;
  keptInReadOnly?: boolean;
  describeWith?: (config: Config) => string;
  execute: (input: Input, context: ToolContext<Config>) => ToolOutcome | Promise<ToolOutcome>;
}>;

export type PlainToolSpec<Input> = ToolSpecBase<Input, undefined> & Readonly<{ config?: undefined }>;

export type ConfiguredToolSpec<Input, Config> = ToolSpecBase<Input, Config> & Readonly<{ config: z.ZodType<Config> }>;

export type ToolSpec<Input, Config = undefined> = [Config] extends [undefined]
  ? PlainToolSpec<Input>
  : ConfiguredToolSpec<Input, Config>;

export type ToolDefinition = Readonly<{
  name: string;
  description: string;
  instructions: string;
  toolClass: ToolClass;
  keptInReadOnly: boolean;
  tool: AgentTool;
  needsApproval: (rawInput: unknown, scope?: RunScope | null) => boolean;
  describeApproval: (rawInput: unknown) => string | null;
  destinationOf: (rawInput: unknown, run: ToolRunContext) => string | null;
  checkConfig: (rawConfig: unknown) => Result<void, string>;
  descriptionFor: (rawConfig: unknown) => string;
  run: (rawInput: unknown, run: ToolRunContext, callId?: string) => Promise<string>;
}>;
