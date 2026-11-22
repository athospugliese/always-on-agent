import { tool } from '@openai/agents';
import type { z } from 'zod';
import { runtimeOf, type SerializableRunContext } from '../agent/run-context';
import { toolFailure } from '../guards/tool-failure.core';
import { exceedsBytes, TOOL_OUTPUT_HARD_MAX_BYTES, truncateText } from '../guards/tool-output.core';
import { err, ok, type Result } from '../shared/result';
import type { RunScope, ToolContext, ToolRunContext } from './tool-context.types';
import type { ConfiguredToolSpec, PlainToolSpec, ToolDefinition, ToolSpecBase } from './tool.types';

export const NO_RUN_CONTEXT = 'Contexto da run indisponível.';
export const CONFIG_NOT_ACCEPTED = 'a tool não aceita configuração.';

type ToolConfigPort<Config> = Readonly<{
  read: (rawConfig: unknown) => Result<Config, string>;
  check: (rawConfig: unknown) => Result<void, string>;
}>;

const describeIssues = (error: z.ZodError): string =>
  error.issues
    .map((issue) => (issue.path.length === 0 ? issue.message : `${issue.path.join('.')}: ${issue.message}`))
    .join('; ');

const withoutConfig: ToolConfigPort<undefined> = {
  read: () => ok(undefined),
  check: (rawConfig) => (rawConfig === undefined ? ok(undefined) : err(CONFIG_NOT_ACCEPTED)),
};

const configOf = <Config>(schema: z.ZodType<Config>): ToolConfigPort<Config> => {
  const read = (rawConfig: unknown): Result<Config, string> => {
    const parsed = schema.safeParse(rawConfig);
    return parsed.success ? ok(parsed.data) : err(describeIssues(parsed.error));
  };
  return {
    read,
    check: (rawConfig) => {
      const config = read(rawConfig);
      return config.ok ? ok(undefined) : config;
    },
  };
};

const build = <Input, Config>(spec: ToolSpecBase<Input, Config>, config: ToolConfigPort<Config>): ToolDefinition => {
  const { approval } = spec;

  const parseInput = (rawInput: unknown): Result<Input, string> => {
    const parsed = spec.parameters.safeParse(rawInput);
    return parsed.success
      ? ok(parsed.data)
      : err(`Argumentos inválidos para ${spec.name}: ${describeIssues(parsed.error)}`);
  };

  const contextOf = (run: ToolRunContext): Result<ToolContext<Config>, string> => {
    const read = config.read(run.toolConfigOf(spec.name));
    return read.ok
      ? ok({ run, config: read.value })
      : err(`Configuração inválida para ${spec.name}: ${read.error}`);
  };

  const outputOf = async (rawInput: unknown, run: ToolRunContext): Promise<string> => {
    const input = parseInput(rawInput);
    if (!input.ok) {
      return toolFailure(input.error);
    }
    const context = contextOf(run);
    if (!context.ok) {
      return toolFailure(context.error);
    }
    const outcome = await spec.execute(input.value, context.value);
    return outcome.ok ? outcome.value : toolFailure(outcome.error);
  };

  const runTool = async (rawInput: unknown, run: ToolRunContext, callId?: string): Promise<string> => {
    const output = await outputOf(rawInput, run);
    if (exceedsBytes(output, run.scope.toolOutputBytes)) {
      run.noteOutputCut(callId ?? run.newId());
    }
    return truncateText(output, TOOL_OUTPUT_HARD_MAX_BYTES);
  };

  const needsApproval = (rawInput: unknown, scope: RunScope | null = null): boolean => {
    if (typeof approval !== 'function') {
      return approval === 'always';
    }
    const input = parseInput(rawInput);
    return !input.ok || approval(input.value, scope);
  };

  const describeApproval = (rawInput: unknown): string | null => {
    const input = parseInput(rawInput);
    return spec.describeApproval === undefined || !input.ok ? null : spec.describeApproval(input.value);
  };

  const destinationOf = (rawInput: unknown, run: ToolRunContext): string | null => {
    const input = parseInput(rawInput);
    const context = contextOf(run);
    return spec.destinationOf === undefined || !input.ok || !context.ok
      ? null
      : spec.destinationOf(input.value, context.value);
  };

  const descriptionFor = (rawConfig: unknown): string => {
    const read = config.read(rawConfig);
    return spec.describeWith === undefined || !read.ok ? spec.description : spec.describeWith(read.value);
  };

  const sdkTool = tool<z.ZodObject, SerializableRunContext>({
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    needsApproval:
      typeof approval === 'function'
        ? (runContext, input: unknown) => Promise.resolve(needsApproval(input, runtimeOf(runContext)?.scope ?? null))
        : approval === 'always',
    execute: (input: unknown, runContext, details) => {
      const run = runtimeOf(runContext);
      return run === undefined ? toolFailure(NO_RUN_CONTEXT) : runTool(input, run, details?.toolCall?.callId);
    },
  });

  return {
    name: spec.name,
    description: spec.description,
    instructions: spec.instructions,
    toolClass: spec.toolClass,
    keptInReadOnly: spec.keptInReadOnly ?? false,
    tool: sdkTool,
    needsApproval,
    describeApproval,
    destinationOf,
    checkConfig: config.check,
    descriptionFor,
    run: runTool,
  };
};

export function defineTool<Input>(spec: PlainToolSpec<Input>): ToolDefinition;
export function defineTool<Input, Config>(spec: ConfiguredToolSpec<Input, Config>): ToolDefinition;
export function defineTool<Input, Config>(
  spec: PlainToolSpec<Input> | ConfiguredToolSpec<Input, Config>,
): ToolDefinition {
  return spec.config === undefined
    ? build(spec, withoutConfig)
    : build(spec, configOf(spec.config));
}
