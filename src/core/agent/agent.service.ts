import { Inject, Injectable } from '@nestjs/common';
import { Agent, run, RunContext, RunState, type AgentInputItem, type Model, type RunToolApprovalItem } from '@openai/agents';
import type { ModelAlias, ResolvedAgent } from '../agents/agents.core';
import { parseToolArguments, type ApprovalRequest, type ApprovalVerdict } from '../approval/approval.core';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { ToolRegistry } from '../registry/tool.registry';
import type { PostgresSession } from '../session/postgres-session';
import type { RunOutcome } from '../worker/worker.core';
import { buildInstructions } from './agent.core';
import { classifyRunError, errorReason } from './agent-errors';
import { toRunContext, type AgentRunContext, type SerializableRunContext } from './run-context';

export const AGENT_MODEL = Symbol('AGENT_MODEL');

export type AgentModelResolver = (alias: ModelAlias) => string | Model;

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
  ): Promise<RunOutcome> {
    const agent = this.buildAgent(resolved);
    try {
      session.excludeFromHistory(preamble);
      const items: AgentInputItem[] = [
        { role: 'user', content: preamble },
        { role: 'user', content: input },
      ];
      const result = await run(agent, items, { context: toRunContext(context), session, maxTurns: this.config.agentMaxTurns });
      return this.toOutcome(result, context);
    } catch (error: unknown) {
      return { kind: 'failed', failure: classifyRunError(error), reason: errorReason(error) };
    }
  }

  async resume(
    resolved: ResolvedAgent,
    savedState: string,
    verdicts: ReadonlyMap<string, ApprovalVerdict>,
    session: PostgresSession,
    context: AgentRunContext,
  ): Promise<RunOutcome> {
    const agent = this.buildAgent(resolved);
    try {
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
      const result = await run(agent, state, { session, maxTurns: this.config.agentMaxTurns });
      return this.toOutcome(result, context);
    } catch (error: unknown) {
      return { kind: 'failed', failure: classifyRunError(error), reason: errorReason(error) };
    }
  }

  private buildAgent(resolved: ResolvedAgent): Agent<SerializableRunContext> {
    const contributions = this.tools.select(resolved.version.toolNames);
    return new Agent<SerializableRunContext>({
      name: resolved.identity.slug,
      instructions: buildInstructions(resolved.version.instructions, contributions),
      model: this.resolveModel(resolved.version.model),
      tools: contributions.flatMap((contribution) => [...contribution.tools]),
    });
  }

  private toOutcome(result: RunResultLike, context: AgentRunContext): RunOutcome {
    const effects = {
      drafts: context.queuedDrafts(),
      memoryWrites: context.stagedMemory(),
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
