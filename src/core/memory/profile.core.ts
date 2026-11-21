import { z } from 'zod';
import { validateTimezone } from '../scheduler/recurrence.core';
import { splitFrontmatter } from '../shared/frontmatter.core';
import { err, ok, type Result } from '../shared/result';

export const PROFILE_PATH = 'profile.md';

export const PROFILE_OUTSIDE_PERSON = 'profile.md só existe para uma pessoa, e esta run não tem pessoa. Nada foi gravado.';

export const profileFitsScope = (path: string, scopeKind: string): boolean => path !== PROFILE_PATH || scopeKind === 'person';

const profileSchema = z.object({ timezone: z.string().min(1).optional() });

export type Profile = Readonly<{ timezone: string | null }>;

export type ProfileError =
  | Readonly<{ kind: 'noFrontmatter' }>
  | Readonly<{ kind: 'invalidFields'; reason: string }>
  | Readonly<{ kind: 'invalidTimezone'; timezone: string }>;

export const parseProfile = (content: string): Result<Profile, ProfileError> => {
  const split = splitFrontmatter(content);
  if (!split.ok) {
    return split.error.kind === 'noFrontmatter' ? err({ kind: 'noFrontmatter' }) : err({ kind: 'invalidFields', reason: split.error.reason });
  }
  const parsed = profileSchema.safeParse(split.value.header ?? {});
  if (!parsed.success) {
    return err({ kind: 'invalidFields', reason: parsed.error.issues.map((issue) => issue.message).join('; ') });
  }
  const timezone = parsed.data.timezone ?? null;
  if (timezone !== null && !validateTimezone(timezone).ok) {
    return err({ kind: 'invalidTimezone', timezone });
  }
  return ok({ timezone });
};

export const describeProfileError = (error: ProfileError): string => {
  switch (error.kind) {
    case 'noFrontmatter':
      return 'profile.md precisa de frontmatter entre linhas "---", por exemplo "timezone: America/Sao_Paulo".';
    case 'invalidFields':
      return `Frontmatter inválido em profile.md: ${error.reason}`;
    case 'invalidTimezone':
      return `Fuso inválido em profile.md: ${error.timezone}. Use um nome IANA, como America/Sao_Paulo.`;
  }
};

export const timezoneFromProfile = (content: string | null, fallback: string): string => {
  if (content === null) {
    return fallback;
  }
  const profile = parseProfile(content);
  return profile.ok ? (profile.value.timezone ?? fallback) : fallback;
};
