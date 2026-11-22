import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { resolveTestDatabaseUrl } from './src/testing/test-database.core';

const resolved = resolveTestDatabaseUrl(process.env);
if (!resolved.ok) {
  throw new Error(resolved.error.message);
}
const databaseUrl = resolved.value.url;

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.integration.spec.ts'],
    globalSetup: ['./src/testing/integration-setup.ts'],
    env: {
      INTEGRATION: '1',
      DATABASE_URL: databaseUrl,
      TEST_DATABASE_URL: databaseUrl,
      QUEUE_PREFIX: 'agent-test',
      MEMORY_EXTRACT: 'false',
    },
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    environment: 'node',
  },
});
