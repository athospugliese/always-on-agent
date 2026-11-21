import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildInstructions } from '../agent/agent.core';
import type { ApprovalRequest } from '../approval/approval.core';
import { err, ok } from '../shared/result';
import { CONFIG_NOT_ACCEPTED, defineTool } from './define-tool';
import type { ToolClass, ToolDefinition } from './tool.types';
import {
  agentToolsFinding,
  checkAgentTools,
  describeApprovalWith,
  describeMissingReplyTool,
  REPLY_TOOL_NAME,
  selectTools,
  toolInstructionSections,
  TOOL_NOT_SELECTED,
  withConfigDescriptions,
  withoutWrites,
} from './tools.core';

const plain = (name: string, toolClass: ToolClass, keptInReadOnly = false): ToolDefinition =>
  defineTool({
    name,
    description: `Descrição de ${name}.`,
    instructions: `Instruções de ${name}.`,
    parameters: z.object({}),
    toolClass,
    approval: 'never',
    keptInReadOnly,
    execute: () => ok(name),
  });

const send = plain('send', 'external', true);
const memoryRead = plain('memory_read', 'read');
const memoryWrite = defineTool({
  name: 'memory_write',
  description: 'Grava um arquivo.',
  instructions: 'Instruções de memory_write.',
  parameters: z.object({ path: z.string(), content: z.string() }),
  toolClass: 'stage',
  approval: ({ path }) => path === 'instructions.md',
  describeApproval: ({ path, content }) => `Alterar **${path}** para:\n> ${content}`,
  execute: ({ path }) => ok(`${path} gravado.`),
});
const webhookPost = defineTool({
  name: 'webhook_post',
  description: 'Posta num webhook.',
  instructions: 'Instruções de webhook_post.',
  parameters: z.object({ webhook: z.string(), content: z.string() }),
  toolClass: 'external',
  approval: 'always',
  config: z.object({ webhooks: z.array(z.string()) }),
  describeWith: ({ webhooks }) => `Posta num webhook. Webhooks: ${webhooks.join(', ')}.`,
  execute: ({ webhook }) => ok(webhook),
});

const catalog: ReadonlyArray<ToolDefinition> = [webhookPost, send, memoryWrite, memoryRead];
const namesOf = (definitions: ReadonlyArray<ToolDefinition>): ReadonlyArray<string> =>
  definitions.map((definition) => definition.name);

describe('selectTools', () => {
  it('returns the wanted definitions sorted by name, whatever the order asked', () => {
    const selected = selectTools(catalog, ['send', 'memory_write', 'memory_read', 'send']);
    expect(selected.ok && namesOf(selected.value)).toEqual(['memory_read', 'memory_write', 'send']);
    const reversed = selectTools([...catalog].reverse(), ['memory_read', 'send', 'memory_write']);
    expect(reversed.ok && namesOf(reversed.value)).toEqual(['memory_read', 'memory_write', 'send']);
  });

  it('names every tool that does not exist, once each, instead of dropping it', () => {
    expect(selectTools(catalog, ['send', 'sned', 'digest_read', 'sned'])).toEqual(
      err({ kind: 'unknownTools', toolNames: ['sned', 'digest_read'] }),
    );
  });

  it('selects nothing from an empty list of names', () => {
    expect(selectTools(catalog, [])).toEqual(ok([]));
  });
});

describe('withoutWrites', () => {
  it('keeps the read tools and the ones kept in read-only mode', () => {
    const esquecida = plain('esquecida', 'stage');
    expect(namesOf(withoutWrites([memoryRead, memoryWrite, send, webhookPost, esquecida]))).toEqual(['memory_read', 'send']);
  });
});

describe('toolInstructionSections', () => {
  it('gives one section per tool, named after the tool', () => {
    const sections = toolInstructionSections([memoryRead, send]);
    expect(sections).toEqual([
      { name: 'memory_read', instructions: 'Instruções de memory_read.' },
      { name: 'send', instructions: 'Instruções de send.' },
    ]);
    expect(buildInstructions('Base.', sections)).toBe(
      'Base.\n\n## memory_read\nInstruções de memory_read.\n\n## send\nInstruções de send.',
    );
  });
});

describe('checkAgentTools', () => {
  const check = (toolNames: ReadonlyArray<string>, toolConfig: Readonly<Record<string, unknown>> = {}) =>
    checkAgentTools(toolNames, toolConfig, catalog, 'send');

  it('accepts known tools with valid config and returns them selected', () => {
    const checked = check(['webhook_post', 'send'], { webhook_post: { webhooks: ['releases'] } });
    expect(checked.ok && namesOf(checked.value.tools)).toEqual(['send', 'webhook_post']);
    expect(checked).toMatchObject({ ok: true, value: { missingReply: false } });
  });

  it('flags an agent that did not select the reply tool, without failing', () => {
    expect(check(['memory_read'])).toMatchObject({ ok: true, value: { missingReply: true } });
    expect(checkAgentTools(['memory_read'], {}, catalog, 'memory_read')).toMatchObject({
      ok: true,
      value: { missingReply: false },
    });
  });

  it('fails on a tool name that does not exist', () => {
    expect(check(['send', 'sned'])).toEqual(err({ kind: 'unknownTools', toolNames: ['sned'] }));
  });

  it('fails when the config trecho of a selected tool does not pass its schema', () => {
    const invalid = check(['send', 'webhook_post'], { webhook_post: { webhooks: 'releases' } });
    expect(invalid).toMatchObject({ ok: false, error: { kind: 'invalidToolConfig', toolName: 'webhook_post' } });
    expect(!invalid.ok && invalid.error.kind === 'invalidToolConfig' && invalid.error.reason).toMatch(/^webhooks: /u);
    expect(check(['send', 'webhook_post'])).toMatchObject({
      ok: false,
      error: { kind: 'invalidToolConfig', toolName: 'webhook_post' },
    });
  });

  it('fails when a selected tool without config schema receives a config', () => {
    expect(check(['send'], { send: { qualquer: true } })).toEqual(
      err({ kind: 'invalidToolConfig', toolName: 'send', reason: CONFIG_NOT_ACCEPTED }),
    );
  });

  it('fails when the config names a tool the agent did not select', () => {
    const config = { webhook_post: { webhooks: ['releases'] } };
    expect(check(['send'], config)).toEqual(
      err({ kind: 'invalidToolConfig', toolName: 'webhook_post', reason: TOOL_NOT_SELECTED }),
    );
    expect(check(['send'], { inexistente: {} })).toEqual(
      err({ kind: 'invalidToolConfig', toolName: 'inexistente', reason: TOOL_NOT_SELECTED }),
    );
  });
});

describe('withConfigDescriptions', () => {
  it('gives the tool the description of the config of the agent, in the definition and in the SDK tool', () => {
    const [described, untouched] = withConfigDescriptions([webhookPost, send], { webhook_post: { webhooks: ['releases'] } });
    expect(described?.description).toBe('Posta num webhook. Webhooks: releases.');
    expect(described?.tool).toMatchObject({ name: 'webhook_post', description: 'Posta num webhook. Webhooks: releases.' });
    expect(described?.tool).not.toBe(webhookPost.tool);
    expect(webhookPost.tool).toMatchObject({ description: 'Posta num webhook.' });
    expect(untouched).toBe(send);
  });

  it('keeps the definition as it is without a config for the tool', () => {
    expect(withConfigDescriptions([webhookPost, send], {})).toEqual([webhookPost, send]);
    expect(withConfigDescriptions([webhookPost], {})[0]).toBe(webhookPost);
  });
});

describe('agentToolsFinding', () => {
  it('finds nothing in an agent with known tools, valid config and the reply tool', () => {
    expect(agentToolsFinding(['send', 'memory_read'], {}, catalog, REPLY_TOOL_NAME)).toBeNull();
  });

  it('reports an invalid definition as an error, with the text of the error', () => {
    expect(agentToolsFinding(['send', 'sned'], {}, catalog, REPLY_TOOL_NAME)).toEqual({
      level: 'error',
      message: 'Tools que não existem no registry: sned',
    });
    expect(agentToolsFinding(['send'], { send: {} }, catalog, REPLY_TOOL_NAME)).toEqual({
      level: 'error',
      message: 'Configuração inválida para send: a tool não aceita configuração.',
    });
  });

  it('reports a missing reply tool as a warning', () => {
    expect(agentToolsFinding(['memory_read'], {}, catalog, REPLY_TOOL_NAME)).toEqual({
      level: 'warning',
      message: describeMissingReplyTool('send'),
    });
    expect(describeMissingReplyTool('send')).toBe('O agente não tem a tool send e não consegue responder a ninguém.');
  });
});

describe('describeApprovalWith', () => {
  const request = (toolName: string, args: unknown): ApprovalRequest => ({ callId: 'call-1', toolName, arguments: args });

  it('uses the text of the tool when it has one', () => {
    expect(describeApprovalWith(memoryWrite, request('memory_write', { path: 'instructions.md', content: 'novo' }))).toBe(
      'Alterar **instructions.md** para:\n> novo',
    );
  });

  it('falls back to the JSON of the arguments, with the same text as today', () => {
    const withoutText = request('webhook_post', { webhook: 'releases', content: 'v1' });
    const unparseable = request('memory_write', { path: 7 });
    const unknownTool = request('nova_tool', { a: 1 });
    expect(describeApprovalWith(webhookPost, withoutText)).toBe(
      'Executar **webhook_post** com:\n```json\n{\n  "webhook": "releases",\n  "content": "v1"\n}\n```',
    );
    expect(describeApprovalWith(memoryWrite, unparseable)).toBe('Executar **memory_write** com:\n```json\n{\n  "path": 7\n}\n```');
    expect(describeApprovalWith(undefined, unknownTool)).toBe('Executar **nova_tool** com:\n```json\n{\n  "a": 1\n}\n```');
  });
});
