import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { err, ok, type Result } from '../shared/result';
import { MODEL_ALIASES, type ModelAlias } from './agents.core';

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

const frontmatterSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  display_name: z.string().min(1),
  avatar_url: z.url().nullish(),
  model: z.enum(MODEL_ALIASES),
  tools: z.array(z.string().min(1)).min(1),
  tool_config: z.record(z.string(), z.unknown()).default({}),
});

export type AgentDefinition = Readonly<{
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  model: ModelAlias;
  toolNames: ReadonlyArray<string>;
  toolConfig: Readonly<Record<string, unknown>>;
  instructions: string;
}>;

export type DefinitionError =
  | Readonly<{ kind: 'noFrontmatter' }>
  | Readonly<{ kind: 'invalidYaml'; reason: string }>
  | Readonly<{ kind: 'invalidFields'; issues: ReadonlyArray<string> }>
  | Readonly<{ kind: 'emptyInstructions' }>
  | Readonly<{ kind: 'unknownTools'; toolNames: ReadonlyArray<string> }>;

export const describeDefinitionError = (error: DefinitionError): string => {
  switch (error.kind) {
    case 'noFrontmatter':
      return 'O arquivo precisa começar com frontmatter entre linhas "---".';
    case 'invalidYaml':
      return `Frontmatter inválido: ${error.reason}`;
    case 'invalidFields':
      return `Campos inválidos no frontmatter: ${error.issues.join('; ')}`;
    case 'emptyInstructions':
      return 'O corpo do arquivo (as instruções do agente) está vazio.';
    case 'unknownTools':
      return `Tools que não existem no registry: ${error.toolNames.join(', ')}`;
  }
};

export const parseAgentDefinition = (raw: string): Result<AgentDefinition, DefinitionError> => {
  const matched = FRONTMATTER.exec(raw.trimStart());
  if (matched === null) {
    return err({ kind: 'noFrontmatter' });
  }
  const [, header = '', body = ''] = matched;
  let loaded: unknown;
  try {
    loaded = parse(header);
  } catch (error: unknown) {
    return err({ kind: 'invalidYaml', reason: error instanceof Error ? error.message : String(error) });
  }
  const parsed = frontmatterSchema.safeParse(loaded);
  if (!parsed.success) {
    return err({
      kind: 'invalidFields',
      issues: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    });
  }
  const instructions = body.trim();
  if (instructions.length === 0) {
    return err({ kind: 'emptyInstructions' });
  }
  return ok({
    slug: parsed.data.slug,
    displayName: parsed.data.display_name,
    avatarUrl: parsed.data.avatar_url ?? null,
    model: parsed.data.model,
    toolNames: parsed.data.tools,
    toolConfig: parsed.data.tool_config,
    instructions,
  });
};

export const validateToolNames = (
  definition: AgentDefinition,
  known: ReadonlyArray<string>,
): Result<AgentDefinition, DefinitionError> => {
  const unknown = definition.toolNames.filter((name) => !known.includes(name));
  return unknown.length === 0 ? ok(definition) : err({ kind: 'unknownTools', toolNames: unknown });
};

export const serializeAgentDefinition = (definition: AgentDefinition): string => {
  const header = stringify({
    slug: definition.slug,
    display_name: definition.displayName,
    avatar_url: definition.avatarUrl,
    model: definition.model,
    tools: [...definition.toolNames],
    tool_config: definition.toolConfig,
  }).trimEnd();
  return `---\n${header}\n---\n\n${definition.instructions.trim()}\n`;
};

export type VersionShape = Readonly<{
  instructions: string;
  model: ModelAlias;
  toolNames: ReadonlyArray<string>;
  toolConfig: Readonly<Record<string, unknown>>;
}>;

export const definitionMatchesVersion = (definition: AgentDefinition, version: VersionShape): boolean =>
  definition.instructions === version.instructions &&
  definition.model === version.model &&
  definition.toolNames.length === version.toolNames.length &&
  definition.toolNames.every((name, index) => name === version.toolNames[index]) &&
  JSON.stringify(definition.toolConfig) === JSON.stringify(version.toolConfig);
