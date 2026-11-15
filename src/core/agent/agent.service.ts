import { Inject, Injectable } from '@nestjs/common';
import { Agent, run, type AgentInputItem, type Model } from '@openai/agents';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { ToolRegistry } from '../registry/tool.registry';
import type { PostgresSession } from '../session/postgres-session';
import type { RunOutcome } from '../worker/worker.core';
import { BASE_INSTRUCTIONS, buildInstructions } from './agent.core';
import { classifyRunError, errorReason } from './agent-errors';
import type { AgentRunContext } from './run-context';

export const AGENT_MODEL = Symbol('AGENT_MODEL');

export type AgentModel = string | Model;

@Injectable()
export class AgentService {
  constructor(
    private readonly tools: ToolRegistry,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AGENT_MODEL) private readonly model: AgentModel,
  ) {}

  async execute(
    preamble: string,
    input: string,
    session: PostgresSession,
    context: AgentRunContext,
  ): Promise<RunOutcome> {
    const contributions = this.tools.list();
    const agent = new Agent<AgentRunContext>({
      name: 'always-on',
      instructions: buildInstructions(BASE_INSTRUCTIONS, contributions),
      model: this.model,
      tools: contributions.flatMap((contribution) => [...contribution.tools]),
    });
    try {
      session.excludeFromHistory(preamble);
      const items: AgentInputItem[] = [
        { role: 'user', content: preamble },
        { role: 'user', content: input },
      ];
      await run(agent, items, { context, session, maxTurns: this.config.agentMaxTurns });
      return { kind: 'completed', drafts: context.queuedDrafts(), memoryWrites: context.stagedMemory(),
        timerOps: context.stagedTimers(),
      };
    } catch (error: unknown) {
      return { kind: 'failed', failure: classifyRunError(error), reason: errorReason(error) };
    }
  }
}
