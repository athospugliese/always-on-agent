import { stringify } from 'yaml';
import { z } from 'zod';
import { splitFrontmatter } from '../shared/frontmatter.core';
import { err, ok, type Result } from '../shared/result';
import type { AgentId, AgentVersionId, ConversationId, OrgId } from '../shared/ids';
import {
  MODEL_ALIASES,
  type AgentAppearance,
  type AgentIdentity,
  type AgentVersion,
  type ModelAlias,
  type NewAgent,
  type NewAgentVersion,
} from './agents.core';
import { versionLimitsSchema, type VersionLimits } from './agent-limits.core';
import type { AgentImportError, DefinitionError } from './agents.errors';

const frontmatterSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  display_name: z.string().min(1),
  description: z
    .string()
    .trim()
    .min(1)
    .max(400)
    .regex(/^[^\n]+$/, 'use uma linha só'),
  avatar_url: z.url().nullish(),
  model: z.enum(MODEL_ALIASES),
  tools: z.array(z.string().min(1)).min(1),
  tool_config: z.record(z.string(), z.unknown()).default({}),
  limits: versionLimitsSchema.default({}),
});

export type AgentDefinition = Readonly<{
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  description: string;
  model: ModelAlias;
  toolNames: ReadonlyArray<string>;
  toolConfig: Readonly<Record<string, unknown>>;
  limits: VersionLimits;
  instructions: string;
}>;

export const parseAgentDefinition = (raw: string): Result<AgentDefinition, DefinitionError> => {
  const split = splitFrontmatter(raw);
  if (!split.ok) {
    return split;
  }
  const loaded = split.value.header;
  const body = split.value.body;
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
    description: parsed.data.description,
    model: parsed.data.model,
    toolNames: parsed.data.tools,
    toolConfig: parsed.data.tool_config,
    limits: parsed.data.limits,
    instructions,
  });
};

export const serializeAgentDefinition = (definition: AgentDefinition): string => {
  const header = stringify({
    slug: definition.slug,
    display_name: definition.displayName,
    avatar_url: definition.avatarUrl,
    description: definition.description,
    model: definition.model,
    tools: [...definition.toolNames],
    tool_config: definition.toolConfig,
    ...(Object.keys(definition.limits).length === 0 ? {} : { limits: definition.limits }),
  }).trimEnd();
  return `---\n${header}\n---\n\n${definition.instructions.trim()}\n`;
};

export type VersionShape = Readonly<{
  description: string;
  instructions: string;
  model: ModelAlias;
  toolNames: ReadonlyArray<string>;
  toolConfig: Readonly<Record<string, unknown>>;
  limits: VersionLimits;
}>;

const withSortedKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(withSortedKeys);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, inner]) => [key, withSortedKeys(inner)]),
  );
};

export const stableJson = (value: unknown): string => JSON.stringify(withSortedKeys(value));

export const definitionMatchesVersion = (definition: AgentDefinition, version: VersionShape): boolean =>
  definition.description === version.description &&
  definition.instructions === version.instructions &&
  definition.model === version.model &&
  stableJson([...definition.toolNames].sort()) === stableJson([...version.toolNames].sort()) &&
  stableJson(definition.toolConfig) === stableJson(version.toolConfig) &&
  stableJson(definition.limits) === stableJson(version.limits);

export type AgentImportSubject = Readonly<{
  identity: AgentIdentity;
  activeVersion: AgentVersion | null;
  latestVersionNumber: number;
}>;

export type AgentImportIds = Readonly<{
  agentId: AgentId;
  versionId: AgentVersionId;
  homeConversationId: ConversationId;
}>;

export type AgentImportPlan =
  | Readonly<{ kind: 'create'; agent: NewAgent; versionId: AgentVersionId; version: number }>
  | Readonly<{
      kind: 'newVersion';
      agentId: AgentId;
      versionId: AgentVersionId;
      version: number;
      definition: NewAgentVersion;
      appearance: AgentAppearance;
    }>
  | Readonly<{ kind: 'updateIdentity'; agentId: AgentId; version: number; appearance: AgentAppearance }>
  | Readonly<{ kind: 'unchanged'; version: number }>;

const versionOf = (definition: AgentDefinition): NewAgentVersion => ({
  description: definition.description,
  instructions: definition.instructions,
  model: definition.model,
  toolNames: definition.toolNames,
  toolConfig: definition.toolConfig,
  limits: definition.limits,
});

export const planAgentImport = (
  definition: AgentDefinition,
  orgId: OrgId,
  existing: AgentImportSubject | null,
  ids: AgentImportIds,
): Result<AgentImportPlan, AgentImportError> => {
  const appearance = { displayName: definition.displayName, avatarUrl: definition.avatarUrl };
  if (existing === null) {
    return ok({
      kind: 'create',
      versionId: ids.versionId,
      version: 1,
      agent: {
        id: ids.agentId,
        orgId,
        slug: definition.slug,
        ...appearance,
        homeConversationId: ids.homeConversationId,
        version: versionOf(definition),
      },
    });
  }
  const { identity, activeVersion, latestVersionNumber } = existing;
  if (identity.status === 'archived') {
    return err({ kind: 'agentArchived', slug: identity.slug });
  }
  if (activeVersion === null || !definitionMatchesVersion(definition, activeVersion)) {
    return ok({
      kind: 'newVersion',
      agentId: identity.id,
      versionId: ids.versionId,
      version: latestVersionNumber + 1,
      definition: versionOf(definition),
      appearance,
    });
  }
  const sameAppearance = identity.displayName === appearance.displayName && identity.avatarUrl === appearance.avatarUrl;
  return ok(
    sameAppearance
      ? { kind: 'unchanged', version: activeVersion.version }
      : { kind: 'updateIdentity', agentId: identity.id, version: activeVersion.version, appearance },
  );
};

export const slugsWithoutFile = (
  catalogSlugs: ReadonlyArray<string>,
  importedSlugs: ReadonlyArray<string>,
): ReadonlyArray<string> => catalogSlugs.filter((slug) => !importedSlugs.includes(slug));
