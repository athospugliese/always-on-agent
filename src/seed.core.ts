import { INSTRUCTIONS_PATH, NOTES_INDEX_PATH } from './core/memory/memory.core';
import type { AgentImportResult } from './core/agents/agent-import.service';
import { err, ok, type Result } from './core/shared/result';
import { parseDiscordConfig, personIdForDiscordUser } from './features/discord/discord.core';
import type { PersonId } from './core/shared/ids';

export type SeedFile = Readonly<{ path: string; content: string }>;

export const BASELINE_MEMORY: ReadonlyArray<SeedFile> = [
  { path: INSTRUCTIONS_PATH, content: '# Instruções do usuário\n' },
  { path: NOTES_INDEX_PATH, content: '# Índice de notas\n' },
];

export const DEFAULT_ORG_NAME = 'Org padrão';
export const OWNER_DISPLAY_NAME = 'Dono';
export const AGENTS_DIRECTORY = 'agents';
export const ROUTINES_DIRECTORY = 'routines';

export type SeedOwner = Readonly<{ discordUserId: string; personId: PersonId }>;
export type SeedError = Readonly<{ kind: 'missingOwner'; message: string }>;

const argumentValue = (argv: ReadonlyArray<string>, name: string): string | undefined => {
  const prefix = `--${name}=`;
  return argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
};

export const resolveOwner = (
  env: Readonly<Record<string, string | undefined>>,
  argv: ReadonlyArray<string>,
): Result<SeedOwner, SeedError> => {
  const discordUserId = (argumentValue(argv, 'owner') ?? env.DISCORD_OWNER_ID ?? '').trim();
  return discordUserId === ''
    ? err({ kind: 'missingOwner', message: 'Set DISCORD_OWNER_ID in .env or pass --owner=<discord user id>.' })
    : ok({ discordUserId, personId: personIdForDiscordUser(discordUserId) });
};

export const resolveAgentSlug = (
  env: Readonly<Record<string, string | undefined>>,
  argv: ReadonlyArray<string>,
): string => argumentValue(argv, 'agent')?.trim() || parseDiscordConfig(env).defaultAgentSlug;

export const describeSeeded = (file: SeedFile, created: ReadonlyArray<string>): string =>
  `memory ${file.path}: ${created.includes(file.path) ? 'created' : 'already present'}`;

export const describeAgentSeed = ({ slug, outcome, version }: AgentImportResult): string => {
  switch (outcome) {
    case 'created':
      return `agent ${slug}: created with version ${String(version)}`;
    case 'newVersion':
      return `agent ${slug}: definition changed, version ${String(version)} activated`;
    case 'identityUpdated':
      return `agent ${slug}: name or avatar updated, still on version ${String(version)}`;
    case 'unchanged':
      return `agent ${slug}: already up to date`;
  }
};

export const describeAgentWithoutFile = (slug: string): string =>
  `agent ${slug}: aviso: existe no banco e não tem arquivo em ${AGENTS_DIRECTORY}/. Nada foi arquivado. Para aposentar: npm run agent:status -- --agent=${slug} --status=archived`;
