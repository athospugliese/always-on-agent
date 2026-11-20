import { err, ok, type Result } from '../core/shared/result';

export const DEFAULT_TEST_DATABASE_URL = 'postgresql://agent:agent@localhost:5432/agent_test';

const SAFE_NAME = /^[a-z0-9_]+_test$/;

export type TestDatabase = Readonly<{ url: string; name: string }>;

export type TestDatabaseError = Readonly<{ kind: 'unparsableUrl' | 'unsafeName'; message: string }>;

const parseUrl = (raw: string): URL | null => {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
};

export const resolveTestDatabaseUrl = (
  env: Readonly<Record<string, string | undefined>>,
): Result<TestDatabase, TestDatabaseError> => {
  const raw = env.TEST_DATABASE_URL?.trim() || DEFAULT_TEST_DATABASE_URL;
  const url = parseUrl(raw);
  if (url === null) {
    return err({ kind: 'unparsableUrl', message: `TEST_DATABASE_URL is not a valid URL: ${raw}` });
  }
  const name = url.pathname.replace(/^\//, '');
  if (!SAFE_NAME.test(name)) {
    return err({
      kind: 'unsafeName',
      message: `Integration tests refuse to run against "${name}": the database name must end with _test.`,
    });
  }
  return ok({ url: raw, name });
};
