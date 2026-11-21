import type { AgentId, AgentVersionId } from '../shared/ids';
import type { Result } from '../shared/result';
import type { ResolvedAgent } from './agents.core';
import { describeAgentToolsError, type AgentToolsError } from '../tools/tools.errors';

export type AgentLookupError =
  | Readonly<{ kind: 'agentNotFound'; agentId: AgentId }>
  | Readonly<{ kind: 'slugNotFound'; slug: string }>
  | Readonly<{ kind: 'agentDisabled'; slug: string }>
  | Readonly<{ kind: 'agentArchived'; slug: string }>
  | Readonly<{ kind: 'noActiveVersion'; slug: string }>
  | Readonly<{ kind: 'versionGone'; agentVersionId: AgentVersionId }>
  | Readonly<{ kind: 'unknownTools'; slug: string; toolNames: ReadonlyArray<string>; resolved: ResolvedAgent }>
  | Readonly<{ kind: 'invalidToolConfig'; slug: string; toolName: string; reason: string; resolved: ResolvedAgent }>;

export const describeAgentLookupError = (error: AgentLookupError): string => {
  switch (error.kind) {
    case 'agentNotFound':
      return `Agente ${error.agentId} não existe.`;
    case 'slugNotFound':
      return `Não existe agente com o slug ${error.slug}.`;
    case 'agentDisabled':
      return `Agente ${error.slug} está desabilitado.`;
    case 'agentArchived':
      return `Agente ${error.slug} está arquivado.`;
    case 'noActiveVersion':
      return `Agente ${error.slug} não tem versão ativa.`;
    case 'versionGone':
      return `A versão ${error.agentVersionId} do agente não existe mais, então a aprovação pendente não pode ser retomada.`;
    case 'unknownTools':
    case 'invalidToolConfig':
      return `A versão ${String(error.resolved.version.version)} do agente ${error.slug} não pode rodar. ${describeAgentToolsError(error)}`;
  }
};

export const misconfiguredAgent = (
  resolved: ResolvedAgent,
  error: AgentToolsError,
): AgentLookupError => {
  const { slug } = resolved.identity;
  switch (error.kind) {
    case 'unknownTools':
      return { kind: 'unknownTools', slug, toolNames: error.toolNames, resolved };
    case 'invalidToolConfig':
      return { kind: 'invalidToolConfig', slug, toolName: error.toolName, reason: error.reason, resolved };
  }
};

export const isAgentMisconfigured = (error: AgentLookupError): boolean =>
  error.kind === 'unknownTools' || error.kind === 'invalidToolConfig';

export const agentBehind = (lookup: Result<ResolvedAgent, AgentLookupError>): ResolvedAgent | null => {
  if (lookup.ok) {
    return lookup.value;
  }
  return lookup.error.kind === 'unknownTools' || lookup.error.kind === 'invalidToolConfig' ? lookup.error.resolved : null;
};

export const isAgentInactive = (error: AgentLookupError): boolean =>
  error.kind === 'agentDisabled' || error.kind === 'agentArchived';

export type DefinitionError =
  | Readonly<{ kind: 'noFrontmatter' }>
  | Readonly<{ kind: 'invalidYaml'; reason: string }>
  | Readonly<{ kind: 'invalidFields'; issues: ReadonlyArray<string> }>
  | Readonly<{ kind: 'emptyInstructions' }>;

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
  }
};

export type AgentImportError =
  | Readonly<{ kind: 'definition'; error: DefinitionError }>
  | Readonly<{ kind: 'tools'; error: AgentToolsError }>
  | Readonly<{ kind: 'agentArchived'; slug: string }>;

export const describeAgentImportError = (error: AgentImportError): string => {
  switch (error.kind) {
    case 'definition':
      return describeDefinitionError(error.error);
    case 'tools':
      return describeAgentToolsError(error.error);
    case 'agentArchived':
      return `O agente ${error.slug} está arquivado. Desarquive antes de importar o arquivo dele.`;
  }
};
