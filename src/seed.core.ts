import { INSTRUCTIONS_PATH, NOTES_INDEX_PATH } from './core/memory/memory.core';
import { err, ok, type Result } from './core/shared/result';
import { userIdForDiscordUser } from './features/discord/discord.core';

export type SeedFile = Readonly<{ path: string; content: string }>;

export const BASELINE_MEMORY: ReadonlyArray<SeedFile> = [
  { path: INSTRUCTIONS_PATH, content: '# Instruções do usuário\n' },
  { path: NOTES_INDEX_PATH, content: '# Índice de notas\n' },
];

export type SeedOwner = Readonly<{ discordUserId: string; userId: string }>;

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
    ? err({
        kind: 'missingOwner',
        message: 'Set DISCORD_OWNER_ID in .env or pass --owner=<discord user id>.',
      })
    : ok({ discordUserId, userId: userIdForDiscordUser(discordUserId) });
};

export const describeSeeded = (file: SeedFile, created: ReadonlyArray<string>): string =>
  `memory ${file.path}: ${created.includes(file.path) ? 'created' : 'already present'}`;
