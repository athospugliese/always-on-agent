import { describe, expect, it } from 'vitest';
import { BASELINE_MEMORY, describeAgentSeed, describeAgentWithoutFile, describeSeeded, resolveAgentSlug, resolveOwner } from './seed.core';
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

describe('describeAgentSeed', () => {
  it('says what the import did to the agent', () => {
    const result = { slug: 'ferro', version: 2, warnings: [] };
    expect(describeAgentSeed({ ...result, outcome: 'created', version: 1 })).toBe('agent ferro: created with version 1');
    expect(describeAgentSeed({ ...result, outcome: 'newVersion' })).toBe('agent ferro: definition changed, version 2 activated');
    expect(describeAgentSeed({ ...result, outcome: 'identityUpdated' })).toBe(
      'agent ferro: name or avatar updated, still on version 2',
    );
    expect(describeAgentSeed({ ...result, outcome: 'unchanged' })).toBe('agent ferro: already up to date');
  });

  it('warns about a catalog agent that lost its file without archiving it', () => {
    expect(describeAgentWithoutFile('velho')).toBe(
      'agent velho: aviso: existe no banco e não tem arquivo em agents/. Nada foi arquivado. Para aposentar: npm run agent:status -- --agent=velho --status=archived',
    );
  });
});

describe('resolveAgentSlug', () => {
  it('prefers the argument, then the default agent of the config', () => {
    expect(resolveAgentSlug({ DISCORD_DEFAULT_AGENT: 'arquivista' }, ['--agent=novo'])).toBe('novo');
    expect(resolveAgentSlug({ DISCORD_DEFAULT_AGENT: 'arquivista' }, [])).toBe('arquivista');
    expect(resolveAgentSlug({ DISCORD_DEFAULT_AGENT: 'arquivista' }, ['--agent='])).toBe('arquivista');
  });
});
