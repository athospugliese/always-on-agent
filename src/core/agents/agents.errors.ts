import type { AgentId, AgentVersionId } from '../shared/ids';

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
