import { describe, expect, it } from 'vitest';
import { planMemoryWrite } from './memory.core';
import { parseProfile, profileFitsScope, timezoneFromProfile } from './profile.core';

describe('parseProfile', () => {
  it('reads the timezone from the frontmatter', () => {
    expect(parseProfile('---\ntimezone: Asia/Tokyo\n---\nPrefere respostas curtas.')).toEqual({
      ok: true,
      value: { timezone: 'Asia/Tokyo' },
    });
  });

  it('rejects an unknown timezone and a file without frontmatter', () => {
    expect(parseProfile('---\ntimezone: Lua/Base\n---\n')).toEqual({
      ok: false,
      error: { kind: 'invalidTimezone', timezone: 'Lua/Base' },
    });
    expect(parseProfile('timezone: Asia/Tokyo').ok).toBe(false);
  });
});

describe('timezoneFromProfile', () => {
  it('falls back when the profile is missing, broken or has no timezone', () => {
    expect(timezoneFromProfile('---\ntimezone: Europe/Lisbon\n---\n', 'UTC')).toBe('Europe/Lisbon');
    expect(timezoneFromProfile(null, 'America/Sao_Paulo')).toBe('America/Sao_Paulo');
    expect(timezoneFromProfile('sem frontmatter', 'UTC')).toBe('UTC');
    expect(timezoneFromProfile('---\nnome: Ana\n---\n', 'UTC')).toBe('UTC');
  });
});

describe('planMemoryWrite for profile.md', () => {
  it('accepts a valid profile and refuses an invalid timezone', () => {
    expect(planMemoryWrite('profile.md', '---\ntimezone: Asia/Tokyo\n---\n').ok).toBe(true);
    expect(planMemoryWrite('profile.md', '---\ntimezone: Lua/Base\n---\n')).toMatchObject({
      ok: false,
      error: { kind: 'invalidProfile' },
    });
  });
});

describe('profileFitsScope', () => {
  it('only lets a person scope hold profile.md', () => {
    expect(profileFitsScope('profile.md', 'person')).toBe(true);
    expect(profileFitsScope('profile.md', 'agent')).toBe(false);
    expect(profileFitsScope('notes/a.md', 'agent')).toBe(true);
  });
});
