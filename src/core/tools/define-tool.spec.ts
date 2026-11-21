import { Agent, run, RunContext } from '@openai/agents';
import { assistantMessage, functionCall, ScriptedModel } from '@openai/agents/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fakeToolRunContext, runTool, type FakeToolRunContext } from '../../testing/run-tool';
import { toRunContext, type SerializableRunContext } from '../agent/run-context';
import { isMarkedToolFailure, toolFailure } from '../guards/tool-failure.core';
import { MAX_TOOL_OUTPUT_BYTES, truncatedCallIds, truncateToolOutputs } from '../guards/tool-output.core';
import { err, ok } from '../shared/result';
import { CONFIG_NOT_ACCEPTED, defineTool, NO_RUN_CONTEXT } from './define-tool';
import type { ToolDefinition } from './tool.types';

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

const echoTool = defineTool({
  name: 'echo',
  description: 'Repete o texto.',
  instructions: 'Use echo para repetir um texto.',
  parameters: z.object({ text: z.string(), loud: z.boolean().nullable().default(null) }),
  toolClass: 'read',
  approval: 'never',
  execute: ({ text, loud }) => (text === '' ? err('texto vazio') : ok(loud === true ? text.toUpperCase() : text)),
});

const noteTool = defineTool({
  name: 'note_write',
  description: 'Grava uma nota.',
  instructions: 'Use note_write para gravar notas.',
  parameters: z.object({ path: z.string(), content: z.string() }),
  toolClass: 'stage',
  approval: ({ path }) => path === 'instructions.md',
  describeApproval: ({ path, content }) => `Alterar **${path}** para:\n> ${content}`,
  execute: async ({ path, content }, { run: runContext, config }) => {
    const known = await runContext.listMemory();
    runContext.stageMemory({ path, content });
    return ok(`${path} gravado (${String(known.length)} antes, config ${String(config)}).`);
  },
});

const postTool = defineTool({
  name: 'hook_post',
  description: 'Posta num webhook.',
  instructions: 'Use hook_post só quando pedirem.',
  parameters: z.object({ webhook: z.string(), content: z.string() }),
  toolClass: 'external',
  approval: 'always',
  keptInReadOnly: true,
  config: z.object({ webhooks: z.array(z.string()), prefix: z.string().default('webhook') }),
  describeWith: ({ webhooks }) => `Posta num webhook. Webhooks: ${webhooks.join(', ')}.`,
  destinationOf: ({ webhook }, { config }) => (config.webhooks.includes(webhook) ? `${config.prefix}:${webhook}` : null),
  execute: ({ webhook, content }, { run: runContext, config }) => {
    if (!config.webhooks.includes(webhook)) {
      return err(`Webhook ${webhook} não permitido. Permitidos: ${config.webhooks.join(', ')}.`);
    }
    runContext.queue({ channel: config.prefix, kind: 'message', body: { address: webhook, text: content } });
    return ok(`Na fila para ${webhook}.`);
  },
});

const bigTool = defineTool({
  name: 'big_read',
  description: 'Devolve um texto do tamanho pedido.',
  instructions: 'Use big_read nos testes.',
  parameters: z.object({ bytes: z.number().int() }),
  toolClass: 'read',
  approval: 'never',
  execute: ({ bytes }) => ok('x'.repeat(bytes)),
});

const brokenTool = defineTool({
  name: 'broken',
  description: 'Sempre quebra.',
  instructions: 'Nunca use.',
  parameters: z.object({}),
  toolClass: 'read',
  approval: 'never',
  execute: () => Promise.reject(new Error('bug inesperado')),
});

const withHooks = (webhooks: unknown): FakeToolRunContext =>
  fakeToolRunContext({ scope: { toolConfig: { hook_post: { webhooks } } } });

const functionToolOf = (definition: ToolDefinition) => {
  const sdkTool = definition.tool;
  if (sdkTool.type !== 'function') {
    throw new Error(`${definition.name} is not a function tool`);
  }
  return sdkTool;
};

const resultSchema = z.object({ type: z.literal('function_call_result'), callId: z.string(), output: z.unknown() });
const textSchema = z.object({ type: z.literal('text'), text: z.string() });

const outputTextOf = (output: unknown): string => {
  const text = textSchema.safeParse(output);
  return text.success ? text.data.text : String(output);
};

const callThroughSdk = async (
  definition: ToolDefinition,
  args: Record<string, unknown>,
  context: FakeToolRunContext | null,
  callId = 'call-1',
) => {
  const model = new ScriptedModel([[functionCall(definition.name, args, { callId })], [assistantMessage('fim')]]);
  const agent = new Agent<SerializableRunContext>({ name: 'teste', instructions: 'Teste.', model, tools: [definition.tool] });
  const result = await run(agent, 'oi', context === null ? {} : { context: toRunContext(context) });
  const sent = model.calls.length < 2 ? [] : model.lastCall?.request.input;
  const outputs = (typeof sent === 'string' || sent === undefined ? [] : sent).flatMap((item) => {
    const parsed = resultSchema.safeParse(item);
    return parsed.success ? [{ callId: parsed.data.callId, text: outputTextOf(parsed.data.output) }] : [];
  });
  return { result, outputs, modelCalls: model.calls.length };
};

describe('defineTool', () => {
  it('carries the metadata of the spec and builds the SDK tool with the same name and schema', () => {
    expect(echoTool).toMatchObject({
      name: 'echo',
      description: 'Repete o texto.',
      instructions: 'Use echo para repetir um texto.',
      toolClass: 'read',
      keptInReadOnly: false,
    });
    expect(postTool).toMatchObject({ toolClass: 'external', keptInReadOnly: true });
    const sdkTool = functionToolOf(postTool);
    expect(sdkTool).toMatchObject({ name: 'hook_post', description: 'Posta num webhook.', strict: true });
    expect(sdkTool.parameters).toMatchObject({ type: 'object', required: ['webhook', 'content'] });
  });

  describe('run', () => {
    it('returns the text of an ok outcome, with the schema defaults applied', async () => {
      expect(await runTool(echoTool, { text: 'oi' }, fakeToolRunContext())).toBe('oi');
      expect(await runTool(echoTool, { text: 'oi', loud: true }, fakeToolRunContext())).toBe('OI');
    });

    it('turns an err outcome into a marked tool failure', async () => {
      const output = await runTool(echoTool, { text: '' }, fakeToolRunContext());
      expect(output).toBe(toolFailure('texto vazio'));
      expect(isMarkedToolFailure(output)).toBe(true);
    });

    it('gives the tool the run context, so effects are staged on it', async () => {
      const context = fakeToolRunContext({ memory: { 'notes/a.md': 'a' } });
      const output = await runTool(noteTool, { path: 'notes/b.md', content: 'b' }, context);
      expect(output).toBe('notes/b.md gravado (1 antes, config undefined).');
      expect(context.stagedMemory()).toEqual([{ path: 'notes/b.md', content: 'b' }]);
      expect(await context.readMemory('notes/b.md')).toBe('b');
    });

    it('describes the schema issues as a tool failure and does not execute', async () => {
      const context = fakeToolRunContext();
      const output = await runTool(noteTool, { path: 7 }, context);
      expect(isMarkedToolFailure(output)).toBe(true);
      expect(output).toContain('Argumentos inválidos para note_write');
      expect(output).toContain('path: ');
      expect(output).toContain('content: ');
      expect(context.stagedMemory()).toEqual([]);
      expect(isMarkedToolFailure(await runTool(noteTool, 'texto solto', context))).toBe(true);
    });

    it('lets an unexpected exception through instead of hiding it as an expected error', async () => {
      await expect(runTool(brokenTool, {}, fakeToolRunContext())).rejects.toThrow('bug inesperado');
    });
  });

  describe('config', () => {
    it('hands the validated trecho of the tool to execute, with defaults applied', async () => {
      const context = withHooks(['releases']);
      expect(await runTool(postTool, { webhook: 'releases', content: 'v1' }, context)).toBe('Na fila para releases.');
      expect(context.queuedDrafts()).toEqual([
        { channel: 'webhook', kind: 'message', body: { address: 'releases', text: 'v1' } },
      ]);
      expect(await runTool(postTool, { webhook: 'outro', content: 'v1' }, context)).toBe(
        toolFailure('Webhook outro não permitido. Permitidos: releases.'),
      );
    });

    it('fails without executing when the trecho is missing or invalid', async () => {
      for (const context of [fakeToolRunContext(), withHooks('releases'), withHooks([1])]) {
        const output = await runTool(postTool, { webhook: 'releases', content: 'v1' }, context);
        expect(isMarkedToolFailure(output)).toBe(true);
        expect(output).toContain('Configuração inválida para hook_post: ');
        expect(context.queuedDrafts()).toEqual([]);
      }
    });

    it('gives undefined to a tool without config schema, whatever the agent declares', async () => {
      const context = fakeToolRunContext({ scope: { toolConfig: { note_write: { qualquer: true } } } });
      expect(await runTool(noteTool, { path: 'notes/a.md', content: 'a' }, context)).toContain('config undefined');
    });

    it('checks a raw config against the schema of the tool', () => {
      expect(postTool.checkConfig({ webhooks: ['releases'] })).toEqual(ok(undefined));
      expect(postTool.checkConfig({ webhooks: 'releases' })).toMatchObject({ ok: false });
      expect(postTool.checkConfig(undefined)).toMatchObject({ ok: false });
      expect(postTool.checkConfig({})).toEqual(err(expect.stringMatching(/^webhooks: /u)));
    });

    it('describes itself for a config, and falls back to the static description', () => {
      expect(postTool.descriptionFor({ webhooks: ['releases', 'anuncios'] })).toBe(
        'Posta num webhook. Webhooks: releases, anuncios.',
      );
      expect(postTool.descriptionFor({ webhooks: 'releases' })).toBe('Posta num webhook.');
      expect(postTool.descriptionFor(undefined)).toBe('Posta num webhook.');
      expect(noteTool.descriptionFor({ qualquer: true })).toBe('Grava uma nota.');
      expect(noteTool.descriptionFor(undefined)).toBe('Grava uma nota.');
    });

    it('refuses a config for a tool that declares no config schema', () => {
      expect(noteTool.checkConfig(undefined)).toEqual(ok(undefined));
      expect(noteTool.checkConfig({ qualquer: true })).toEqual(err(CONFIG_NOT_ACCEPTED));
    });
  });

  describe('output cut', () => {
    it('cuts an output above the limit and notes the cut with the call id', async () => {
      const context = fakeToolRunContext();
      const output = await bigTool.run({ bytes: MAX_TOOL_OUTPUT_BYTES + 1 }, context, 'call-9');
      expect(byteLength(output)).toBeLessThanOrEqual(MAX_TOOL_OUTPUT_BYTES);
      expect(output).toContain('Resultado cortado');
      expect(context.cutOutputs()).toEqual(['call-9']);
    });

    it('leaves an output at the limit alone and notes nothing', async () => {
      const context = fakeToolRunContext();
      const output = await bigTool.run({ bytes: MAX_TOOL_OUTPUT_BYTES }, context, 'call-9');
      expect(output).toBe('x'.repeat(MAX_TOOL_OUTPUT_BYTES));
      expect(context.cutOutputs()).toEqual([]);
    });

    it('notes the cut under a fresh id when there is no call id', async () => {
      const context = fakeToolRunContext();
      await runTool(bigTool, { bytes: MAX_TOOL_OUTPUT_BYTES + 1 }, context);
      await runTool(bigTool, { bytes: MAX_TOOL_OUTPUT_BYTES + 1 }, context);
      expect(context.cutOutputs()).toEqual(['id-1', 'id-2']);
    });

    it('produces a text that the cut of the model request does not cut again', async () => {
      const output = await bigTool.run({ bytes: 3 * MAX_TOOL_OUTPUT_BYTES }, fakeToolRunContext(), 'call-9');
      const items = [{ type: 'function_call_result', callId: 'call-9', output }];
      expect(truncatedCallIds(items, truncateToolOutputs(items))).toEqual([]);
    });
  });

  describe('approval', () => {
    const sdkAnswer = (definition: ToolDefinition, rawInput: unknown): Promise<boolean> =>
      functionToolOf(definition).needsApproval(new RunContext(toRunContext(fakeToolRunContext())), rawInput, 'call-1');

    it('never asks for a tool declared as never', async () => {
      for (const rawInput of [{ text: 'oi' }, { text: 7 }, 'solto']) {
        expect(echoTool.needsApproval(rawInput)).toBe(false);
        expect(await sdkAnswer(echoTool, rawInput)).toBe(false);
      }
    });

    it('always asks for a tool declared as always', async () => {
      for (const rawInput of [{ webhook: 'releases', content: 'v1' }, { webhook: 7 }, 'solto']) {
        expect(postTool.needsApproval(rawInput)).toBe(true);
        expect(await sdkAnswer(postTool, rawInput)).toBe(true);
      }
    });

    it('asks what the function of the input decides, and asks when the input does not parse', async () => {
      const cases: ReadonlyArray<readonly [unknown, boolean]> = [
        [{ path: 'instructions.md', content: 'x' }, true],
        [{ path: 'notes/a.md', content: 'x' }, false],
        [{ path: 'notes/a.md' }, true],
        ['solto', true],
      ];
      for (const [rawInput, expected] of cases) {
        expect(noteTool.needsApproval(rawInput)).toBe(expected);
        expect(await sdkAnswer(noteTool, rawInput)).toBe(expected);
      }
    });

    it('describes the request with the text of the tool, or null without one or without valid input', () => {
      expect(noteTool.describeApproval({ path: 'instructions.md', content: 'novo' })).toBe(
        'Alterar **instructions.md** para:\n> novo',
      );
      expect(noteTool.describeApproval({ path: 'instructions.md' })).toBeNull();
      expect(postTool.describeApproval({ webhook: 'releases', content: 'v1' })).toBeNull();
      expect(echoTool.describeApproval({ text: 'oi' })).toBeNull();
    });
  });

  describe('destinationOf', () => {
    it('reads the destination from the input and the config of the tool', () => {
      const context = withHooks(['releases']);
      expect(postTool.destinationOf({ webhook: 'releases', content: 'v1' }, context)).toBe('webhook:releases');
      expect(postTool.destinationOf({ webhook: 'outro', content: 'v1' }, context)).toBeNull();
    });

    it('is null without a destinationOf, without valid input or without valid config', () => {
      expect(echoTool.destinationOf({ text: 'oi' }, fakeToolRunContext())).toBeNull();
      expect(postTool.destinationOf({ webhook: 7 }, withHooks(['releases']))).toBeNull();
      expect(postTool.destinationOf({ webhook: 'releases', content: 'v1' }, fakeToolRunContext())).toBeNull();
    });
  });

  describe('through the SDK', () => {
    it('executes with the run context of the run and hands the output to the model', async () => {
      const context = fakeToolRunContext();
      const { outputs } = await callThroughSdk(noteTool, { path: 'notes/a.md', content: 'a' }, context);
      expect(outputs).toEqual([{ callId: 'call-1', text: 'notes/a.md gravado (0 antes, config undefined).' }]);
      expect(context.stagedMemory()).toEqual([{ path: 'notes/a.md', content: 'a' }]);
    });

    it('marks an expected error as a tool failure in the output the model reads', async () => {
      const { outputs } = await callThroughSdk(echoTool, { text: '', loud: null }, fakeToolRunContext());
      expect(outputs).toEqual([{ callId: 'call-1', text: toolFailure('texto vazio') }]);
    });

    it('answers with a marked failure when the run has no context', async () => {
      const { outputs } = await callThroughSdk(echoTool, { text: 'oi', loud: null }, null);
      expect(outputs).toEqual([{ callId: 'call-1', text: toolFailure(NO_RUN_CONTEXT) }]);
    });

    it('notes a cut output under the call id of the SDK', async () => {
      const context = fakeToolRunContext();
      const { outputs } = await callThroughSdk(bigTool, { bytes: MAX_TOOL_OUTPUT_BYTES + 1 }, context, 'call-7');
      expect(outputs.map((output) => byteLength(output.text) <= MAX_TOOL_OUTPUT_BYTES)).toEqual([true]);
      expect(context.cutOutputs()).toEqual(['call-7']);
    });

    it('interrupts the run for approval before executing', async () => {
      const context = withHooks(['releases']);
      const { result, modelCalls } = await callThroughSdk(postTool, { webhook: 'releases', content: 'v1' }, context);
      expect(result.interruptions.map((item) => item.toolName)).toEqual(['hook_post']);
      expect(modelCalls).toBe(1);
      expect(context.queuedDrafts()).toEqual([]);
    });

    it('interrupts only when the function of the input asks', async () => {
      const asked = await callThroughSdk(noteTool, { path: 'instructions.md', content: 'x' }, fakeToolRunContext());
      const free = await callThroughSdk(noteTool, { path: 'notes/a.md', content: 'x' }, fakeToolRunContext());
      expect(asked.result.interruptions).toHaveLength(1);
      expect(free.result.interruptions).toHaveLength(0);
    });
  });
});
