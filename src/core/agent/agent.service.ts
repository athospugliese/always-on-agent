import { Inject, Injectable } from '@nestjs/common';
import {
  Agent,
  run,
  RunContext,
  RunState,
  type AgentInputItem,
  type CallModelInputFilter,
  type Model,
  type RunToolApprovalItem,
} from '@openai/agents';
import { shapeWindow } from '../session/window.core';
import { resolveAgentLimits, type AgentLimits } from '../agents/agent-limits.core';
import { DREAM_MAX_TURNS } from '../memory/dream.core';
import { COMPACTION_INSTRUCTIONS, compactionOutputSchema, type CompactionOutput } from '../session/compaction.core';
import { EXTRACTION_INSTRUCTIONS, extractionOutputSchema, type ExtractionOutput } from '../memory/extraction.core';
import type { z } from 'zod';
import type { ModelAlias, ResolvedAgent } from '../agents/agents.core';
import {
  approvalMessage,
  parseToolArguments,
  type ApprovalRequest,
  type ApprovalVerdict,
} from '../approval/approval.core';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { err, ok, type Result } from '../shared/result';
import { ToolRegistry } from '../tools/tool.registry';
import { describeApprovalWith } from '../tools/tools.core';
import { describeAgentToolsError } from '../tools/tools.errors';
import type { RoutineScope } from '../routines/routine.core';
import { withRoutineScope } from './routine-scope';
import type { PostgresSession } from '../session/postgres-session';
import type { RunGuard } from '../guards/run-guard';
import type { RunMeter } from '../usage/run-meter';
import type { RunOutcome } from '../worker/worker.core';
import { buildAgentSpec } from './agent-spec.core';
import { classifyRunError, errorReason } from './agent-errors';
import { MeteredModel } from './metered-model';
import { abortReasonOf } from './run-abort';
import { runtimeOf, toRunContext, type AgentRunContext, type SerializableRunContext } from './run-context';

export const AGENT_MODEL = Symbol('AGENT_MODEL');

export type AgentModelResolver = (alias: ModelAlias) => Model | Promise<Model>;

export type RunOptions = Readonly<{
  meter: RunMeter;
  guard: RunGuard;
  signal: AbortSignal;
  readOnly: boolean;
  routineScope: RoutineScope | null;
  dreaming: boolean;
  preferences: string | null;
}>;

export const REJECTION_MESSAGE = 'O usuário rejeitou esta ação (ou o pedido expirou). Não tente de novo sem um novo pedido dele.';

type RunResultLike = Readonly<{ interruptions?: RunToolApprovalItem[]; state: { toString(): string } }>;

const toApprovalRequest = (item: RunToolApprovalItem): ApprovalRequest | null => {
  const raw = item.rawItem;
  if (raw.type !== 'function_call') {
    return null;
  }
  return { callId: raw.callId, toolName: item.toolName ?? raw.name, arguments: parseToolArguments(raw.arguments) };
};

@Injectable()
export class AgentService {
  constructor(
    private readonly tools: ToolRegistry,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AGENT_MODEL) private readonly resolveModel: AgentModelResolver,
  ) {}

  async execute(
    resolved: ResolvedAgent,
    preamble: string,
    input: string | null,
    session: PostgresSession,
    context: AgentRunContext,
    options: RunOptions,
  ): Promise<RunOutcome> {
    const { signal } = options;
    try {
      const built = await this.buildAgent(resolved, options);
      if (!built.ok) {
        return { kind: 'failed', failure: 'configuration', reason: built.error };
      }
      const agent = built.value;
      const historyLength = (await session.getItems()).length;
      session.excludeFromHistory(preamble);
      const items: AgentInputItem[] = [
        { role: 'user', content: preamble },
        ...(input === null ? [] : [{ role: 'user' as const, content: input }]),
      ];
      const result = await run(agent, items, {
        context: toRunContext(context),
        session,
        maxTurns: (options.dreaming ? DREAM_MAX_TURNS : this.limitsOf(resolved).maxTurns) + 1,
        signal,
        callModelInputFilter: this.windowFilter(this.limitsOf(resolved), historyLength, session),
      });
      return this.toOutcome(result, context);
    } catch (error: unknown) {
      return this.failureOf(error, signal);
    } finally {
      options.guard.recordTruncations(context.cutOutputs());
    }
  }

  async resume(
    resolved: ResolvedAgent,
    savedState: string,
    verdicts: ReadonlyMap<string, ApprovalVerdict>,
    session: PostgresSession,
    context: AgentRunContext,
    options: RunOptions,
  ): Promise<RunOutcome> {
    const { signal } = options;
    try {
      const built = await this.buildAgent(resolved, options);
      if (!built.ok) {
        return { kind: 'failed', failure: 'configuration', reason: built.error };
      }
      const agent = built.value;
      const historyLength = (await session.getItems()).length;
      const state = await RunState.fromStringWithContext(agent, savedState, new RunContext(toRunContext(context)), {
        contextStrategy: 'replace',
      });
      for (const item of state.getInterruptions()) {
        const request = toApprovalRequest(item);
        if (request !== null && verdicts.get(request.callId) === 'approved') {
          state.approve(item);
        } else {
          state.reject(item, { message: REJECTION_MESSAGE });
        }
      }
      const result = await run(agent, state, {
        session,
        maxTurns: this.limitsOf(resolved).maxTurns + 1,
        signal,
        callModelInputFilter: this.windowFilter(this.limitsOf(resolved), historyLength, null),
      });
      return this.toOutcome(result, context);
    } catch (error: unknown) {
      return this.failureOf(error, signal);
    } finally {
      options.guard.recordTruncations(context.cutOutputs());
    }
  }

  summarize(
    transcript: string,
    meter: RunMeter,
    guard: RunGuard,
    signal: AbortSignal,
  ): Promise<Result<CompactionOutput, string>> {
    return this.structured('compactador', COMPACTION_INSTRUCTIONS, compactionOutputSchema, transcript, { meter, guard, signal });
  }

  extract(
    input: string,
    meter: RunMeter,
    guard: RunGuard,
    signal: AbortSignal,
  ): Promise<Result<ExtractionOutput, string>> {
    return this.structured('extrator', EXTRACTION_INSTRUCTIONS, extractionOutputSchema, input, { meter, guard, signal });
  }

  private async structured<Output>(
    name: string,
    instructions: string,
    schema: z.ZodType<Output> & z.ZodObject,
    input: string,
    call: Readonly<{ meter: RunMeter; guard: RunGuard; signal: AbortSignal }>,
  ): Promise<Result<Output, string>> {
    try {
      const agent = new Agent({
        name,
        instructions,
        model: new MeteredModel(await this.resolveModel('fast'), call.meter, call.guard),
        outputType: schema,
      });
      const result = await run(agent, input, { maxTurns: 2, signal: call.signal });
      const parsed = schema.safeParse(result.finalOutput);
      return parsed.success ? ok(parsed.data) : err(`saída fora do formato: ${parsed.error.message}`);
    } catch (error: unknown) {
      return err(errorReason(error));
    }
  }

  describeApproval(request: ApprovalRequest): string {
    return approvalMessage(describeApprovalWith(this.tools.find(request.toolName), request));
  }

  private limitsOf(resolved: ResolvedAgent): AgentLimits {
    return resolveAgentLimits(resolved.version.limits, this.config.limits);
  }

  private windowFilter(limits: AgentLimits, historyLength: number, session: PostgresSession | null): CallModelInputFilter {
    return async ({ modelData, context }) => {
      runtimeOf({ context })?.trackLiveItems(modelData.input);
      await session?.checkpointTurn(modelData.input.slice(historyLength));
      return { ...modelData, input: [...shapeWindow(modelData.input, limits.window, historyLength)] };
    };
  }

  private failureOf(error: unknown, signal: AbortSignal): RunOutcome {
    const aborted = abortReasonOf(signal);
    if (aborted !== null) {
      return { kind: 'aborted', reason: aborted };
    }
    return { kind: 'failed', failure: classifyRunError(error), reason: errorReason(error) };
  }

  private async buildAgent(
    resolved: ResolvedAgent,
    options: RunOptions,
  ): Promise<Result<Agent<SerializableRunContext>, string>> {
    const built = buildAgentSpec(resolved, this.tools.all(), {
      modelNames: this.config,
      readOnly: options.readOnly,
      routineScope: options.routineScope,
      defaultLimits: this.config.limits,
      dreaming: options.dreaming,
      preferences: options.preferences,
    });
    if (!built.ok) {
      return err(describeAgentToolsError(built.error));
    }
    const spec = built.value;
    const model = await this.resolveModel(options.dreaming ? 'strong' : spec.model.alias);
    return ok(
      new Agent<SerializableRunContext>({
        name: spec.name,
        instructions: spec.instructions,
        model: new MeteredModel(model, options.meter, options.guard),
        tools:
          spec.routineScope === null
            ? spec.tools.map((definition) => definition.tool)
            : [...withRoutineScope(spec.tools, spec.routineScope)],
      }),
    );
  }

  private toOutcome(result: RunResultLike, context: AgentRunContext): RunOutcome {
    const effects = {
      drafts: context.queuedDrafts(),
      memoryWrites: context.stagedMemory(),
      deliveryWrites: context.stagedAfterDelivery(),
      timerOps: context.stagedTimers(),
    };
    const requests = (result.interruptions ?? [])
      .map(toApprovalRequest)
      .filter((request): request is ApprovalRequest => request !== null);
    if (requests.length > 0) {
      return { kind: 'deferred', state: result.state.toString(), requests, effects };
    }
    return { kind: 'completed', ...effects };
  }
}
