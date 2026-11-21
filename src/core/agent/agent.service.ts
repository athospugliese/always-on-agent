import { Inject, Injectable } from '@nestjs/common';
import { Agent, run, RunContext, RunState, type AgentInputItem, type Model, type RunToolApprovalItem } from '@openai/agents';
import type { ModelAlias, ResolvedAgent } from '../agents/agents.core';
import { parseToolArguments, type ApprovalRequest, type ApprovalVerdict } from '../approval/approval.core';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { ToolRegistry, withoutWrites } from '../registry/tool.registry';
import type { RoutineScope } from '../routines/routine.core';
import { withRoutineScope } from './routine-scope';
import type { PostgresSession } from '../session/postgres-session';
import type { RunGuard } from '../guards/run-guard';
import type { RunMeter } from '../usage/run-meter';
import type { RunOutcome } from '../worker/worker.core';
import { buildInstructions } from './agent.core';
import { classifyRunError, errorReason } from './agent-errors';
import { MeteredModel } from './metered-model';
import { abortReasonOf } from './run-abort';
import { toRunContext, type AgentRunContext, type SerializableRunContext } from './run-context';

export const AGENT_MODEL = Symbol('AGENT_MODEL');

export type AgentModelResolver = (alias: ModelAlias) => Model | Promise<Model>;

export type RunOptions = Readonly<{
  meter: RunMeter;
  guard: RunGuard;
  signal: AbortSignal;
  readOnly: boolean;
  routineScope: RoutineScope | null;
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
    input: string,
    session: PostgresSession,
    context: AgentRunContext,
    options: RunOptions,
  ): Promise<RunOutcome> {
    const { signal } = options;
    try {
      const agent = await this.buildAgent(resolved, options);
      session.excludeFromHistory(preamble);
      const items: AgentInputItem[] = [
        { role: 'user', content: preamble },
        { role: 'user', content: input },
      ];
      const result = await run(agent, items, { context: toRunContext(context), session, maxTurns: this.sdkMaxTurns(), signal });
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
      const agent = await this.buildAgent(resolved, options);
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
      const result = await run(agent, state, { session, maxTurns: this.sdkMaxTurns(), signal });
      return this.toOutcome(result, context);
    } catch (error: unknown) {
      return this.failureOf(error, signal);
    } finally {
      options.guard.recordTruncations(context.cutOutputs());
    }
  }

  private sdkMaxTurns(): number {
    return this.config.agentMaxTurns + 1;
  }

  private failureOf(error: unknown, signal: AbortSignal): RunOutcome {
    const aborted = abortReasonOf(signal);
    if (aborted !== null) {
      return { kind: 'aborted', reason: aborted };
    }
    return { kind: 'failed', failure: classifyRunError(error), reason: errorReason(error) };
  }

  private async buildAgent(resolved: ResolvedAgent, options: RunOptions): Promise<Agent<SerializableRunContext>> {
    const selected = this.tools.select(resolved.version.toolNames);
    const writable = options.readOnly ? withoutWrites(selected) : selected;
    const contributions = options.routineScope === null ? writable : withRoutineScope(writable, options.routineScope);
    const model = await this.resolveModel(resolved.version.model);
    return new Agent<SerializableRunContext>({
      name: resolved.identity.slug,
      instructions: buildInstructions(resolved.version.instructions, contributions),
      model: new MeteredModel(model, options.meter, options.guard),
      tools: contributions.flatMap((contribution) => [...contribution.tools]),
    });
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
