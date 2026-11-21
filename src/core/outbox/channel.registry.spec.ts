import { describe, expect, it } from 'vitest';
import { ok } from '../shared/result';
import { ChannelRegistry } from './channel.registry';
import type { ChannelSender } from './outbox.types';

const sender = (channel: string): ChannelSender => ({ channel, send: () => Promise.resolve(ok(undefined)) });

describe('ChannelRegistry', () => {
  it('finds a sender by its channel and lists the registered channels', () => {
    const registry = new ChannelRegistry();
    const discord = sender('discord');
    registry.register(discord);
    registry.register(sender('webhook'));
    expect(registry.find('discord')).toBe(discord);
    expect(registry.find('email')).toBeUndefined();
    expect(registry.registered()).toEqual(['discord', 'webhook']);
  });

  it('rejects a second sender for the same channel and keeps the first', () => {
    const registry = new ChannelRegistry();
    const first = sender('discord');
    registry.register(first);
    expect(() => {
      registry.register(sender('discord'));
    }).toThrow('Channel sender already registered for channel discord');
    expect(registry.find('discord')).toBe(first);
    expect(registry.registered()).toEqual(['discord']);
  });
});
