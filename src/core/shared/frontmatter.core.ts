import { parse } from 'yaml';
import { err, ok, type Result } from './result';

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export type FrontmatterError = Readonly<{ kind: 'noFrontmatter' }> | Readonly<{ kind: 'invalidYaml'; reason: string }>;

export type Frontmatter = Readonly<{ header: unknown; body: string }>;

export const splitFrontmatter = (raw: string): Result<Frontmatter, FrontmatterError> => {
  const matched = FRONTMATTER.exec(raw.trimStart());
  if (matched === null) {
    return err({ kind: 'noFrontmatter' });
  }
  const [, header = '', body = ''] = matched;
  try {
    return ok({ header: parse(header) as unknown, body: body.trim() });
  } catch (error: unknown) {
    return err({ kind: 'invalidYaml', reason: error instanceof Error ? error.message : String(error) });
  }
};
