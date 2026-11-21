import { tool } from '@openai/agents';
import { z } from 'zod';
import { runtimeOf, type AgentRunContext } from '../../core/agent/run-context';
import {
  describeTimer,
  planCancel,
  planFollowup,
  planSchedule,
  type Timer,
  type TimerScope,
} from '../../core/scheduler/scheduler.core';
import { describeTimerError } from '../../core/scheduler/scheduler.errors';
import { describeDueAtError, resolveDueAt } from './timers.core';
import { toolFailure } from '../../core/guards/tool-failure.core';
import { timerIdOf } from '../../core/shared/ids';

const NO_CONTEXT = toolFailure('Contexto da run indisponível.');

const contextOf = runtimeOf;

const scopeFor = async (context: AgentRunContext): Promise<TimerScope> => ({
  id: timerIdOf(context.newId()),
  scope: context.eventScope,
  now: context.scope.now,
  replyTo: context.replyTo,
  activeCount: (await context.activeTimers()).length,
});

const confirm = (timer: Timer, context: AgentRunContext): string =>
  `Timer criado (vale ao fim da run): ${describeTimer(timer, context.scope.timezone)}`;

export const timerFollowupTool = tool({
  name: 'timer_followup',
  description: 'Agenda um retorno único. Informe in_minutes ou at (ISO 8601 com offset).',
  parameters: z.object({
    note: z.string().describe('O que fazer quando o timer vencer.'),
    in_minutes: z.number().int().positive().nullable(),
    at: z.string().nullable(),
  }),
  execute: async ({ note, in_minutes, at }, runContext): Promise<string> => {
    const context = contextOf(runContext);
    if (context === undefined) {
      return NO_CONTEXT;
    }
    const dueAt = resolveDueAt({ inMinutes: in_minutes, at }, context.scope.now);
    if (!dueAt.ok) {
      return toolFailure(describeDueAtError(dueAt.error));
    }
    const planned = planFollowup({ note, dueAt: dueAt.value }, await scopeFor(context));
    if (!planned.ok) {
      return toolFailure(describeTimerError(planned.error));
    }
    context.stageTimer({ kind: 'create', timer: planned.value });
    return confirm(planned.value, context);
  },
});

export const timerScheduleTool = tool({
  name: 'timer_schedule',
  description: 'Agenda um retorno recorrente com RRULE (sem DTSTART) e timezone IANA. Pede aprovação do usuário.',
  needsApproval: true,
  parameters: z.object({
    note: z.string().describe('O que fazer a cada disparo.'),
    rrule: z.string().describe('Ex.: FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0'),
    timezone: z.string().nullable().describe('IANA; null usa o timezone padrão.'),
  }),
  execute: async ({ note, rrule, timezone }, runContext): Promise<string> => {
    const context = contextOf(runContext);
    if (context === undefined) {
      return NO_CONTEXT;
    }
    const planned = planSchedule(
      { note, rrule, timezone: timezone ?? context.scope.timezone },
      await scopeFor(context),
    );
    if (!planned.ok) {
      return toolFailure(describeTimerError(planned.error));
    }
    context.stageTimer({ kind: 'create', timer: planned.value });
    return confirm(planned.value, context);
  },
});

export const timerListTool = tool({
  name: 'timer_list',
  description: 'Lista os timers ativos do usuário.',
  parameters: z.object({}),
  execute: async (_input, runContext): Promise<string> => {
    const context = contextOf(runContext);
    if (context === undefined) {
      return NO_CONTEXT;
    }
    const active = await context.activeTimers();
    return active.length === 0
      ? 'Nenhum timer ativo.'
      : active.map((timer) => describeTimer(timer, context.scope.timezone)).join('\n');
  },
});

export const timerCancelTool = tool({
  name: 'timer_cancel',
  description: 'Cancela um timer ativo pelo id.',
  parameters: z.object({ timer_id: z.string() }),
  execute: async ({ timer_id }, runContext): Promise<string> => {
    const context = contextOf(runContext);
    if (context === undefined) {
      return NO_CONTEXT;
    }
    const planned = planCancel(timer_id, await context.activeTimers());
    if (!planned.ok) {
      return toolFailure(describeTimerError(planned.error));
    }
    context.stageTimer(planned.value);
    return `Timer ${timer_id} cancelado (vale ao fim da run).`;
  },
});
