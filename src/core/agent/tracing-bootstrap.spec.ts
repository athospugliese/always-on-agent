import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const run = promisify(execFile);
const bootstrapUrl = pathToFileURL(join(__dirname, 'tracing-bootstrap.ts')).href;
const probe =
  'const sdk = await import("@openai/agents");' +
  'console.log(sdk.getGlobalTraceProvider().createTrace({}) instanceof sdk.NoopTrace ? "disabled" : "enabled");';

const productionEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production' };
  delete env.OPENAI_AGENTS_DISABLE_TRACING;
  delete env.OPENAI_API_KEY;
  delete env.VITEST;
  return env;
};

const tracingStateInProduction = async (script: string): Promise<string> => {
  const { stdout } = await run(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], {
    env: productionEnv(),
    cwd: process.cwd(),
  });
  return stdout.trim();
};

describe('tracing bootstrap', () => {
  it('leaves SDK tracing on in production when the bootstrap is not loaded', async () => {
    expect(await tracingStateInProduction(probe)).toBe('enabled');
  });

  it('turns SDK tracing off in production when the bootstrap is loaded first', async () => {
    expect(await tracingStateInProduction(`await import(${JSON.stringify(bootstrapUrl)});${probe}`)).toBe('disabled');
  });
});
