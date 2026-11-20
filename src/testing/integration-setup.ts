import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { resolveTestDatabaseUrl } from './test-database.core';

const MIGRATIONS_FOLDER = 'drizzle';

const adminUrl = (url: URL): string => {
  const admin = new URL(url.href);
  admin.pathname = '/postgres';
  return admin.href;
};

const ensureDatabase = async (url: URL, name: string): Promise<void> => {
  const pool = new Pool({ connectionString: adminUrl(url) });
  try {
    const found = await pool.query('select 1 from pg_database where datname = $1', [name]);
    if (found.rowCount === 0) {
      await pool.query(`create database "${name}"`);
    }
  } finally {
    await pool.end();
  }
};

const applyMigrations = async (url: URL): Promise<void> => {
  const pool = new Pool({ connectionString: url.href });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await pool.end();
  }
};

export const setup = async (): Promise<void> => {
  const resolved = resolveTestDatabaseUrl(process.env);
  if (!resolved.ok) {
    throw new Error(resolved.error.message);
  }
  const url = new URL(resolved.value.url);
  await ensureDatabase(url, resolved.value.name);
  await applyMigrations(url);
};
