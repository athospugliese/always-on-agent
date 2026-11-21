import { RunContext } from '@openai/agents';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fakeToolRunContext } from '../../testing/run-tool';
import type { RoutineScope } from '../routines/routine.core';
import { ok } from '../shared/result';
import { defineTool } from '../tools/define-tool';
import type { AgentTool, ToolApproval, ToolClass } from '../tools/tool.types';
import { withRoutineScope } from './routine-scope';
import { toRunContext } from './run-context';

type PostInput = Readonly<{ target: string }>;

const postTool = (name: string, toolClass: ToolClass, approval: ToolApproval<PostInput>) =>
  defineTool({
    name,
    description: `Descrição de ${name}.`,
    instructions: `Instruções de ${name}.`,
    parameters: z.object({ target: z.string() }),
    toolClass,
    approval,
    destinationOf: ({ target }) => `canal:${target}`,
    execute: ({ target }) => ok(target),
  });

const plainTool = (name: string, toolClass: ToolClass) =>
  defineTool({
    name,
    description: `Descrição de ${name}.`,
    instructions: `Instruções de ${name}.`,
    parameters: z.object({}),
    toolClass,
    approval: 'never',
    execute: () => ok(name),
  });

const asks = (sdkTool: AgentTool | undefined, rawInput: unknown): Promise<boolean> => {
  if (sdkTool?.type !== 'function') {
    throw new Error('expected a function tool');
  }
  return sdkTool.needsApproval(new RunContext(toRunContext(fakeToolRunContext())), rawInput, 'call-1');
};

const scope: RoutineScope = { allowedTools: ['post', 'note_write'], allowedDestinations: ['canal:geral'] };

describe('withRoutineScope', () => {
  it('leaves a read tool as it is, even outside the allowed tools', async () => {
    const listTool = plainTool('list', 'read');
    const [scoped] = withRoutineScope([listTool], scope);
    expect(scoped).toBe(listTool.tool);
    expect(await asks(scoped, {})).toBe(false);
  });

  it('asks approval for a write tool the routine did not allow', async () => {
    const [stage, external] = withRoutineScope([plainTool('timer_followup', 'stage'), postTool('hook', 'external', 'never')], scope);
    expect(await asks(stage, {})).toBe(true);
    expect(await asks(external, { target: 'geral' })).toBe(true);
  });

  it('lets an allowed write tool run when it has no destination or the destination is allowed', async () => {
    const [note, post] = withRoutineScope([plainTool('note_write', 'stage'), postTool('post', 'external', 'never')], scope);
    expect(await asks(note, {})).toBe(false);
    expect(await asks(post, { target: 'geral' })).toBe(false);
  });

  it('asks approval for an allowed tool that targets a destination outside the scope', async () => {
    const [post] = withRoutineScope([postTool('post', 'external', 'never')], scope);
    expect(await asks(post, { target: 'diretoria' })).toBe(true);
  });

  it('keeps the approval the tool already asks for', async () => {
    const [always, conditional] = withRoutineScope(
      [postTool('post', 'external', 'always'), postTool('note_write', 'stage', ({ target }) => target === 'instructions')],
      { allowedTools: ['post', 'note_write'], allowedDestinations: ['canal:geral', 'canal:instructions', 'canal:notas'] },
    );
    expect(await asks(always, { target: 'geral' })).toBe(true);
    expect(await asks(conditional, { target: 'instructions' })).toBe(true);
    expect(await asks(conditional, { target: 'notas' })).toBe(false);
  });
});
