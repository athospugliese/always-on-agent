import { tool } from '@openai/agents';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { withoutWrites, type ToolContribution } from './tool.registry';

const named = (name: string) => tool({ name, description: name, parameters: z.object({}), execute: () => 'ok' });

describe('withoutWrites', () => {
  it('drops write tools but keeps the ones that only reply in the conversation', () => {
    const contributions: ReadonlyArray<ToolContribution> = [
      { name: 'chat', instructions: '', tools: [named('send')], writeTools: ['send'], replyTools: ['send'] },
      { name: 'memory', instructions: '', tools: [named('memory_read'), named('memory_write')], writeTools: ['memory_write'] },
      { name: 'webhooks', instructions: '', tools: [named('webhook_post')], writeTools: ['webhook_post'] },
    ];
    expect(withoutWrites(contributions).map((entry) => entry.tools.map((item) => item.name))).toEqual([['send'], ['memory_read']]);
  });
});
