import { describe, expect, it } from 'vitest';
import { toolFailure } from '../../core/guards/tool-failure.core';
import { describeTimer, type Timer } from '../../core/scheduler/scheduler.core';
import { timerIdOf } from '../../core/shared/ids';
import { fakeToolRunContext, FAKE_RUN_SCOPE, runTool } from '../../testing/run-tool';
import { timerCancelTool, timerFollowupTool, timerListTool, timerScheduleTool } from './timers.tools';

const DAILY_AT_EIGHT = 'FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0';

const activeTimer: Timer = {
  id: timerIdOf('timer-1'),
  scope: FAKE_RUN_SCOPE.event,
  kind: 'followup',
  dueAt: new Date('2026-01-05T13:00:00.000Z'),
  rrule: null,
  timezone: null,
  payload: { note: 'beber água', replyTo: FAKE_RUN_SCOPE.replyTo, task: null },
  createdAt: FAKE_RUN_SCOPE.now,
  routineId: null,
};

describe('timer_followup', () => {
  it('stages a one-off timer relative to the clock of the run and confirms it', async () => {
    const context = fakeToolRunContext();
    const output = await runTool(timerFollowupTool, { note: ' beber água ', in_minutes: 30, at: null }, context);
    const expected: Timer = {
      ...activeTimer,
      id: timerIdOf('id-1'),
      dueAt: new Date('2026-01-05T12:30:00.000Z'),
    };
    expect(timerFollowupTool).toMatchObject({ toolClass: 'stage', keptInReadOnly: false });
    expect(timerFollowupTool.needsApproval({ note: 'x', in_minutes: 30, at: null })).toBe(false);
    expect(context.stagedTimers()).toEqual([{ kind: 'create', timer: expected }]);
    expect(output).toBe(`Timer criado (vale ao fim da run): ${describeTimer(expected, 'America/Sao_Paulo')}`);
  });

  it('links the follow-up to a task file and refuses a path outside tasks/', async () => {
    const context = fakeToolRunContext();
    await runTool(timerFollowupTool, { note: 'seguir', in_minutes: 30, at: null, task: 'tasks/deploy.md' }, context);
    expect(context.stagedTimers()).toMatchObject([{ timer: { payload: { task: 'tasks/deploy.md' } } }]);
    const refused = await runTool(timerFollowupTool, { note: 'x', in_minutes: 30, at: null, task: 'notes/a.md' }, context);
    expect(refused).toContain('Tarefa inválida');
  });

  it('accepts an absolute time with offset', async () => {
    const context = fakeToolRunContext();
    await runTool(timerFollowupTool, { note: 'reunião', in_minutes: null, at: '2026-01-06T09:00:00-03:00' }, context);
    expect(context.stagedTimers()).toMatchObject([{ kind: 'create', timer: { dueAt: new Date('2026-01-06T12:00:00.000Z') } }]);
  });

  it('fails without a time, with a date without offset and with a time too close', async () => {
    const context = fakeToolRunContext();
    expect(await runTool(timerFollowupTool, { note: 'x', in_minutes: null, at: null }, context)).toBe(
      toolFailure('Informe in_minutes ou at.'),
    );
    expect(await runTool(timerFollowupTool, { note: 'x', in_minutes: null, at: '2026-01-06T09:00:00' }, context)).toBe(
      toolFailure('Data inválida: 2026-01-06T09:00:00. Use ISO 8601 com offset, como 2026-11-16T09:00:00-03:00.'),
    );
    expect(await runTool(timerFollowupTool, { note: 'x', in_minutes: null, at: '2026-01-05T12:00:30Z' }, context)).toBe(
      toolFailure('O follow-up precisa ser pelo menos 1 min no futuro.'),
    );
    expect(context.stagedTimers()).toEqual([]);
  });
});

describe('timer_schedule', () => {
  it('stages a recurring timer in the timezone of the run when none is given', async () => {
    const context = fakeToolRunContext();
    const output = await runTool(timerScheduleTool, { note: 'digest', rrule: DAILY_AT_EIGHT, timezone: null }, context);
    const [staged] = context.stagedTimers();
    expect(timerScheduleTool.toolClass).toBe('stage');
    expect(staged).toMatchObject({
      kind: 'create',
      timer: {
        id: 'id-1',
        kind: 'schedule',
        dueAt: new Date('2026-01-06T11:00:00.000Z'),
        rrule: DAILY_AT_EIGHT,
        timezone: 'America/Sao_Paulo',
        payload: { note: 'digest', replyTo: FAKE_RUN_SCOPE.replyTo },
      },
    });
    expect(output).toContain('Timer criado (vale ao fim da run): id=id-1 | schedule | ');
    expect(output).toContain(`rrule=${DAILY_AT_EIGHT} | tz=America/Sao_Paulo | nota="digest"`);
  });

  it('fails on a rule it cannot expand', async () => {
    const context = fakeToolRunContext();
    const output = await runTool(timerScheduleTool, { note: 'digest', rrule: 'FREQ=DAILY', timezone: 'UTC' }, context);
    expect(output.startsWith(toolFailure(''))).toBe(true);
    expect(context.stagedTimers()).toEqual([]);
  });

  it('always asks approval and describes the request with the rule, the timezone and the quoted note', () => {
    const named = { note: 'digest\ndas fontes', rrule: DAILY_AT_EIGHT, timezone: 'UTC' };
    const defaulted = { note: 'digest', rrule: DAILY_AT_EIGHT, timezone: null };
    const empty = { note: 'digest', rrule: DAILY_AT_EIGHT, timezone: '' };
    expect(timerScheduleTool.needsApproval(named)).toBe(true);
    expect(timerScheduleTool.describeApproval(named)).toBe(
      `Criar schedule \`${DAILY_AT_EIGHT}\` (UTC):\n> digest\n> das fontes`,
    );
    expect(timerScheduleTool.describeApproval(empty)).toBe(`Criar schedule \`${DAILY_AT_EIGHT}\` (timezone padrão):\n> digest`);
    expect(timerScheduleTool.describeApproval(defaulted)).toBe(`Criar schedule \`${DAILY_AT_EIGHT}\` (null):\n> digest`);
  });
});

describe('timer_list', () => {
  it('is a read tool that lists the active timers, staged ones included', async () => {
    const context = fakeToolRunContext({ timers: [activeTimer] });
    expect(timerListTool.toolClass).toBe('read');
    expect(await runTool(timerListTool, {}, context)).toBe(describeTimer(activeTimer, 'America/Sao_Paulo'));
    expect(await runTool(timerListTool, {}, fakeToolRunContext())).toBe('Nenhum timer ativo.');
    await runTool(timerFollowupTool, { note: 'outro', in_minutes: 5, at: null }, context);
    expect((await runTool(timerListTool, {}, context)).split('\n')).toHaveLength(2);
  });
});

describe('timer_cancel', () => {
  it('stages the cancellation of an active timer', async () => {
    const context = fakeToolRunContext({ timers: [activeTimer] });
    expect(timerCancelTool.toolClass).toBe('stage');
    expect(await runTool(timerCancelTool, { timer_id: 'timer-1' }, context)).toBe(
      'Timer timer-1 cancelado (vale ao fim da run).',
    );
    expect(context.stagedTimers()).toEqual([{ kind: 'cancel', timerId: 'timer-1' }]);
  });

  it('fails for a timer that is not active', async () => {
    const context = fakeToolRunContext({ timers: [activeTimer] });
    expect(await runTool(timerCancelTool, { timer_id: 'timer-9' }, context)).toBe(
      toolFailure('Timer timer-9 não encontrado entre os ativos.'),
    );
    expect(context.stagedTimers()).toEqual([]);
  });
});
