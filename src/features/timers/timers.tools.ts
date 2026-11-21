import { z } from 'zod';
import { quote } from '../../core/approval';
import {
  describeTimer,
  describeTimerError,
  planCancel,
  planFollowup,
  planSchedule,
  type Timer,
  type TimerScope,
} from '../../core/scheduler';
import { err, ok, timerIdOf } from '../../core/shared';
import { defineTool, type ToolDefinition, type ToolRunContext } from '../../core/tools';
import { isTaskPath } from '../../core/memory';
import { describeDueAtError, resolveDueAt } from './timers.core';

const NOTE_INSTRUCTIONS = 'A nota do timer é a instrução para você mesmo no futuro: escreva o que fazer e o contexto necessário.';
const CONFIRM_INSTRUCTIONS = 'Confirme ao usuário o horário local do próximo disparo.';
const CLOCK_INSTRUCTIONS = 'A mensagem da run informa a hora atual. Converta horários do usuário com base nela.';

const scopeFor = async (run: ToolRunContext): Promise<TimerScope> => ({
  id: timerIdOf(run.newId()),
  scope: run.scope.event,
  now: run.scope.now,
  replyTo: run.scope.replyTo,
  activeCount: (await run.activeTimers()).length,
});

const confirm = (timer: Timer, run: ToolRunContext): string =>
  `Timer criado (vale ao fim da run): ${describeTimer(timer, run.scope.timezone)}`;

const shownTimezone = (timezone: string | null): string => (timezone === null ? 'null' : timezone || 'timezone padrão');

export const timerFollowupTool = defineTool({
  name: 'timer_followup',
  description: 'Agenda um retorno único. Informe in_minutes ou at (ISO 8601 com offset).',
  instructions: [
    'Você pode agendar o próprio retorno. timer_followup dispara uma vez.',
    NOTE_INSTRUCTIONS,
    CONFIRM_INSTRUCTIONS,
    CLOCK_INSTRUCTIONS,
  ].join('\n'),
  parameters: z.object({
    note: z.string().describe('O que fazer quando o timer vencer.'),
    in_minutes: z.number().int().positive().nullable(),
    at: z.string().nullable(),
    task: z
      .string()
      .nullable()
      .default(null)
      .describe('Arquivo da tarefa que o retorno continua (tasks/<nome>.md); a run do retorno recebe o estado dela.'),
  }),
  toolClass: 'stage',
  approval: 'never',
  execute: async ({ note, in_minutes: inMinutes, at, task }, { run }) => {
    const dueAt = resolveDueAt({ inMinutes, at }, run.scope.now);
    if (!dueAt.ok) {
      return err(describeDueAtError(dueAt.error));
    }
    if (task !== null && !isTaskPath(task)) {
      return err(`Tarefa inválida: ${task}. Use tasks/<nome>.md.`);
    }
    const planned = planFollowup({ note, dueAt: dueAt.value, task }, await scopeFor(run));
    if (!planned.ok) {
      return err(describeTimerError(planned.error));
    }
    run.stageTimer({ kind: 'create', timer: planned.value });
    return ok(confirm(planned.value, run));
  },
});

export const timerScheduleTool = defineTool({
  name: 'timer_schedule',
  description: 'Agenda um retorno recorrente com RRULE (sem DTSTART) e timezone IANA. Pede aprovação do usuário.',
  instructions: [
    'timer_schedule dispara de forma recorrente via RRULE (FREQ=DAILY, WEEKLY ou MONTHLY, sempre com BYHOUR e BYMINUTE) num timezone IANA.',
    NOTE_INSTRUCTIONS,
    CONFIRM_INSTRUCTIONS,
    CLOCK_INSTRUCTIONS,
  ].join('\n'),
  parameters: z.object({
    note: z.string().describe('O que fazer a cada disparo.'),
    rrule: z.string().describe('Ex.: FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0'),
    timezone: z.string().nullable().describe('IANA; null usa o timezone padrão.'),
  }),
  toolClass: 'stage',
  approval: 'always',
  describeApproval: ({ note, rrule, timezone }) =>
    `Criar schedule \`${rrule}\` (${shownTimezone(timezone)}):\n${quote(note)}`,
  execute: async ({ note, rrule, timezone }, { run }) => {
    const planned = planSchedule({ note, rrule, timezone: timezone ?? run.scope.timezone }, await scopeFor(run));
    if (!planned.ok) {
      return err(describeTimerError(planned.error));
    }
    run.stageTimer({ kind: 'create', timer: planned.value });
    return ok(confirm(planned.value, run));
  },
});

export const timerListTool = defineTool({
  name: 'timer_list',
  description: 'Lista os timers ativos do usuário.',
  instructions: 'Use timer_list antes de cancelar ou para evitar duplicatas.',
  parameters: z.object({}),
  toolClass: 'read',
  approval: 'never',
  execute: async (_input, { run }) => {
    const active = await run.activeTimers();
    return ok(
      active.length === 0
        ? 'Nenhum timer ativo.'
        : active.map((timer) => describeTimer(timer, run.scope.timezone)).join('\n'),
    );
  },
});

export const timerCancelTool = defineTool({
  name: 'timer_cancel',
  description: 'Cancela um timer ativo pelo id.',
  instructions: 'Use timer_list antes de cancelar.',
  parameters: z.object({ timer_id: z.string() }),
  toolClass: 'stage',
  approval: 'never',
  execute: async ({ timer_id: timerId }, { run }) => {
    const planned = planCancel(timerId, await run.activeTimers());
    if (!planned.ok) {
      return err(describeTimerError(planned.error));
    }
    run.stageTimer(planned.value);
    return ok(`Timer ${timerId} cancelado (vale ao fim da run).`);
  },
});

export const TIMER_TOOLS: ReadonlyArray<ToolDefinition> = [
  timerFollowupTool,
  timerScheduleTool,
  timerListTool,
  timerCancelTool,
];
