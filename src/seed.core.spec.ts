import { describe, expect, it } from 'vitest';
import { BASELINE_MEMORY, describeSeeded, resolveOwner } from './seed.core';
import { personIdForDiscordUser } from './features/discord/discord.core';

describe('resolveOwner', () => {
  it('derives the owner user id from the environment', () => {
    const resolved = resolveOwner({ DISCORD_OWNER_ID: '12345' }, []);
    expect(resolved).toEqual({ ok: true, value: { discordUserId: '12345', personId: personIdForDiscordUser('12345') } });
  });

  it('lets the owner argument win over the environment', () => {
    const resolved = resolveOwner({ DISCORD_OWNER_ID: '12345' }, ['--owner=99999']);
    expect(resolved.ok ? resolved.value.discordUserId : '').toBe('99999');
  });

  it('reports a missing owner as an error instead of throwing', () => {
    expect(resolveOwner({}, []).ok).toBe(false);
    expect(resolveOwner({ DISCORD_OWNER_ID: '  ' }, []).ok).toBe(false);
  });
});

describe('describeSeeded', () => {
  it('tells apart a created row from one that was already there', () => {
    const lines = BASELINE_MEMORY.map((file) => describeSeeded(file, ['instructions.md']));
    expect(lines).toEqual(['memory instructions.md: created', 'memory notes/index.md: already present']);
  });

  it('covers both baseline files', () => {
    expect(BASELINE_MEMORY.map((file) => file.path)).toEqual(['instructions.md', 'notes/index.md']);
  });
});
