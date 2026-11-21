import type { EventScope } from '../inbox/inbox.types';
import type { VersionLimits } from './agent-limits.core';
import { err, ok, type Result } from '../shared/result';
import type { AgentId, AgentVersionId, ConversationId, OrgId, PersonId } from '../shared/ids';

export type ModelAlias = 'fast' | 'strong';

export const MODEL_ALIASES: ReadonlyArray<ModelAlias> = ['fast', 'strong'];

export type ModelNames = Readonly<{ modelFast: string; modelStrong: string }>;

export const modelNameFor = (alias: ModelAlias, names: ModelNames): string =>
  alias === 'strong' ? names.modelStrong : names.modelFast;

export type AgentStatus = 'active' | 'disabled' | 'archived';

export const AGENT_STATUSES: ReadonlyArray<AgentStatus> = ['active', 'disabled', 'archived'];

export const isAgentStatus = (value: string): value is AgentStatus => AGENT_STATUSES.includes(value as AgentStatus);

export const parseAgentStatus = (value: string): Result<AgentStatus, string> =>
  isAgentStatus(value) ? ok(value) : err(`status inválido: ${value}. Use ${AGENT_STATUSES.join(', ')}.`);

export type AgentIdentity = Readonly<{
  id: AgentId;
  orgId: OrgId;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  homeConversationId: ConversationId;
  status: AgentStatus;
}>;

export type AgentCard = Readonly<{
  id: AgentId;
  orgId: OrgId;
  slug: string;
  displayName: string;
  description: string;
}>;

export type AgentOwner = Readonly<{ id: AgentId; orgId: OrgId }>;

export type AgentVersion = Readonly<{
  id: AgentVersionId;
  agentId: AgentId;
  version: number;
  description: string;
  instructions: string;
  model: ModelAlias;
  toolNames: ReadonlyArray<string>;
  toolConfig: Readonly<Record<string, unknown>>;
  limits: VersionLimits;
}>;

export type ResolvedAgent = Readonly<{ identity: AgentIdentity; version: AgentVersion }>;

export type NewAgentVersion = Readonly<{
  description: string;
  instructions: string;
  model: ModelAlias;
  toolNames: ReadonlyArray<string>;
  toolConfig: Readonly<Record<string, unknown>>;
  limits: VersionLimits;
}>;

export type NewAgent = Readonly<{
  id: AgentId;
  orgId: OrgId;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  homeConversationId: ConversationId;
  version: NewAgentVersion;
}>;

export type AgentImportOutcome = 'created' | 'newVersion' | 'identityUpdated' | 'unchanged';

export type AgentImportResult = Readonly<{
  slug: string;
  outcome: AgentImportOutcome;
  version: number;
  warnings: ReadonlyArray<string>;
}>;

export type AgentStatusChange = Readonly<{ slug: string; from: AgentStatus; to: AgentStatus }>;

export type AgentAppearance = Readonly<{ displayName: string; avatarUrl: string | null }>;

export const scopeForAgent = (
  agent: AgentOwner,
  conversationId: ConversationId,
  personId: PersonId | null,
): EventScope => ({
  orgId: agent.orgId,
  agentId: agent.id,
  conversationId,
  personId,
});

export const homeScopeFor = (agent: AgentIdentity): EventScope =>
  scopeForAgent(agent, agent.homeConversationId, null);

export const isModelAlias = (value: string): value is ModelAlias =>
  MODEL_ALIASES.includes(value as ModelAlias);

export const parseModelAlias = (value: string): Result<ModelAlias, string> =>
  isModelAlias(value) ? ok(value) : err(`modelo inválido: ${value}. Use fast ou strong.`);

export const mentionsAgent = (text: string, slug: string, displayName: string): boolean => {
  const haystack = text.toLowerCase();
  return [slug, displayName].some((needle) => {
    const trimmed = needle.trim().toLowerCase();
    return trimmed.length > 0 && new RegExp(`(^|[^\\p{L}\\p{N}])${escapeForRegExp(trimmed)}([^\\p{L}\\p{N}]|$)`, 'u').test(haystack);
  });
};

const escapeForRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export type RoutingDecision =
  | Readonly<{ kind: 'agent'; agent: AgentCard; reason: 'mentioned' | 'channelDefault' }>
  | Readonly<{ kind: 'ignore'; reason: 'noAgent' }>;

export const routeToAgent = (
  text: string,
  cards: ReadonlyArray<AgentCard>,
  defaultSlug: string,
): RoutingDecision => {
  const mentioned = cards.find((agent) => mentionsAgent(text, agent.slug, agent.displayName));
  if (mentioned !== undefined) {
    return { kind: 'agent', agent: mentioned, reason: 'mentioned' };
  }
  const fallback = cards.find((agent) => agent.slug === defaultSlug);
  return fallback === undefined
    ? { kind: 'ignore', reason: 'noAgent' }
    : { kind: 'agent', agent: fallback, reason: 'channelDefault' };
};
