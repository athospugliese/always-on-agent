import { describe, expect, it } from 'vitest';
import { DEFAULT_TEST_DATABASE_URL, resolveTestDatabaseUrl } from './test-database.core';

describe('resolveTestDatabaseUrl', () => {
  it('falls back to the local agent_test database', () => {
    const resolved = resolveTestDatabaseUrl({});
    expect(resolved).toEqual({ ok: true, value: { url: DEFAULT_TEST_DATABASE_URL, name: 'agent_test' } });
  });

  it('accepts an override whose database name ends with _test', () => {
    const resolved = resolveTestDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://ci:ci@db:5432/ci_test' });
    expect(resolved).toEqual({ ok: true, value: { url: 'postgresql://ci:ci@db:5432/ci_test', name: 'ci_test' } });
  });

  it('refuses a database that is not a test database', () => {
    const resolved = resolveTestDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://agent:agent@localhost:5432/agent' });
    expect(resolved.ok).toBe(false);
    expect(resolved.ok ? '' : resolved.error.kind).toBe('unsafeName');
  });

  it('refuses a url it cannot parse', () => {
    const resolved = resolveTestDatabaseUrl({ TEST_DATABASE_URL: 'not a url' });
    expect(resolved.ok ? '' : resolved.error.kind).toBe('unparsableUrl');
  });

  it('ignores a blank override', () => {
    const resolved = resolveTestDatabaseUrl({ TEST_DATABASE_URL: '   ' });
    expect(resolved.ok ? resolved.value.name : '').toBe('agent_test');
  });
});
