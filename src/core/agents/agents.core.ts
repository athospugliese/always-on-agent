import type { EventScope } from '../inbox/inbox.types';
import { err, ok, type Result } from '../shared/result';
import type { AgentId, AgentVersionId, ConversationId, OrgId, PersonId } from '../shared/ids';

export type ModelAlias = 'fast' | 'strong';

export const MODEL_ALIASES: ReadonlyArray<ModelAlias> = ['fast', 'strong'];

export type ModelNames = Readonly<{ modelFast: string; modelStrong: string }>;

export const modelNameFor = (alias: ModelAlias, names: ModelNames): string =>
  alias === 'strong' ? names.modelStrong : names.modelFast;

export type AgentIdentity = Readonly<{
  id: AgentId;
  orgId: OrgId;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  homeConversationId: ConversationId;
  status: 'active' | 'disabled';
}>;

export type AgentVersion = Readonly<{
  id: AgentVersionId;
  agentId: AgentId;
  version: number;
  instructions: string;
  model: ModelAlias;
  toolNames: ReadonlyArray<string>;
  toolConfig: Readonly<Record<string, unknown>>;
}>;

export type ResolvedAgent = Readonly<{ identity: AgentIdentity; version: AgentVersion }>;

export type AgentLookupError =
  | Readonly<{ kind: 'agentNotFound'; agentId: AgentId }>
  | Readonly<{ kind: 'agentDisabled'; slug: string }>
  | Readonly<{ kind: 'noActiveVersion'; slug: string }>
  | Readonly<{ kind: 'versionGone'; agentVersionId: AgentVersionId }>;

export const describeAgentLookupError = (error: AgentLookupError): string => {
  switch (error.kind) {
    case 'agentNotFound':
      return `Agente ${error.agentId} não existe.`;
    case 'agentDisabled':
      return `Agente ${error.slug} está desabilitado.`;
    case 'noActiveVersion':
      return `Agente ${error.slug} não tem versão ativa.`;
    case 'versionGone':
      return `A versão ${error.agentVersionId} do agente não existe mais, então a aprovação pendente não pode ser retomada.`;
  }
};

export const scopeForAgent = (
  agent: AgentIdentity,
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
  | Readonly<{ kind: 'agent'; agent: AgentIdentity; reason: 'mentioned' | 'channelDefault' }>
  | Readonly<{ kind: 'ignore'; reason: 'noAgent' }>;

export const routeToAgent = (
  text: string,
  agents: ReadonlyArray<AgentIdentity>,
  defaultSlug: string,
): RoutingDecision => {
  const enabled = agents.filter((agent) => agent.status === 'active');
  const mentioned = enabled.find((agent) => mentionsAgent(text, agent.slug, agent.displayName));
  if (mentioned !== undefined) {
    return { kind: 'agent', agent: mentioned, reason: 'mentioned' };
  }
  const fallback = enabled.find((agent) => agent.slug === defaultSlug);
  return fallback === undefined
    ? { kind: 'ignore', reason: 'noAgent' }
    : { kind: 'agent', agent: fallback, reason: 'channelDefault' };
};
