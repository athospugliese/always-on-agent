import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const bootstrapImport = "import './core/agent/tracing-bootstrap';";
const isEntrypoint = (file: string): boolean =>
  file.endsWith('.ts') && !file.endsWith('.spec.ts') && !file.endsWith('.core.ts') && !file.endsWith('.module.ts');

describe('entrypoints', () => {
  it('load the tracing bootstrap before anything else', async () => {
    const entrypoints = (await readdir(__dirname)).filter(isEntrypoint).sort();
    expect(entrypoints).toEqual(expect.arrayContaining(['inject-event.ts', 'main.ts', 'seed.ts']));

    const firstLines = await Promise.all(
      entrypoints.map(async (file) => [file, (await readFile(join(__dirname, file), 'utf8')).split('\n')[0]] as const),
    );

    expect(firstLines).toEqual(entrypoints.map((file) => [file, bootstrapImport]));
  });
});
