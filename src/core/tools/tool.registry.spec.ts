import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { err, ok } from '../shared/result';
import { defineTool } from './define-tool';
import { ToolRegistry } from './tool.registry';
import type { ToolDefinition } from './tool.types';

const named = (name: string): ToolDefinition =>
  defineTool({
    name,
    description: `Descrição de ${name}.`,
    instructions: `Instruções de ${name}.`,
    parameters: z.object({}),
    toolClass: 'read',
    approval: 'never',
    execute: () => ok(name),
  });

describe('ToolRegistry', () => {
  it('keeps the registered definitions and finds one by name', () => {
    const registry = new ToolRegistry();
    const send = named('send');
    const memoryRead = named('memory_read');
    registry.register(send, memoryRead);
    registry.register(named('timer_list'));
    expect(registry.all().map((definition) => definition.name)).toEqual(['send', 'memory_read', 'timer_list']);
    expect(registry.find('memory_read')).toBe(memoryRead);
    expect(registry.find('sned')).toBeUndefined();
  });

  it('refuses a second tool with a name already taken, also inside one call', () => {
    const registry = new ToolRegistry();
    registry.register(named('send'));
    expect(() => {
      registry.register(named('send'));
    }).toThrow('Tool already registered: send');
    expect(() => {
      registry.register(named('timer_list'), named('timer_list'));
    }).toThrow('Tool already registered: timer_list');
  });

  it('selects by name in a stable order and names the tools that do not exist', () => {
    const registry = new ToolRegistry();
    registry.register(named('send'), named('memory_read'), named('timer_list'));
    const selected = registry.select(['timer_list', 'send']);
    expect(selected.ok && selected.value.map((definition) => definition.name)).toEqual(['send', 'timer_list']);
    expect(registry.select(['send', 'sned'])).toEqual(err({ kind: 'unknownTools', toolNames: ['sned'] }));
  });
});
