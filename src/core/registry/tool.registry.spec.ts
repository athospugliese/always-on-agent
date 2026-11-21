import { tool } from '@openai/agents';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { withoutWrites, type ToolContribution } from './tool.registry';

const named = (name: string) => tool({ name, description: name, parameters: z.object({}), execute: () => 'ok' });

describe('withoutWrites', () => {
  it('treats every tool not declared as read as a write, and keeps the reply tools', () => {
    const contributions: ReadonlyArray<ToolContribution> = [
      { name: 'chat', instructions: '', tools: [named('send')], replyTools: ['send'] },
      { name: 'memory', instructions: '', tools: [named('memory_read'), named('memory_write')], readTools: ['memory_read'] },
      { name: 'webhooks', instructions: '', tools: [named('webhook_post')] },
      { name: 'nova', instructions: '', tools: [named('esquecida')] },
    ];
    expect(withoutWrites(contributions).map((entry) => entry.tools.map((item) => item.name))).toEqual([['send'], ['memory_read']]);
  });
});
