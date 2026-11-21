export type ToolSelectionError = Readonly<{ kind: 'unknownTools'; toolNames: ReadonlyArray<string> }>;

export type AgentToolsError =
  | ToolSelectionError
  | Readonly<{ kind: 'invalidToolConfig'; toolName: string; reason: string }>;

export const describeToolSelectionError = (error: ToolSelectionError): string =>
  `Tools que não existem no registry: ${error.toolNames.join(', ')}`;

export const describeAgentToolsError = (error: AgentToolsError): string => {
  switch (error.kind) {
    case 'unknownTools':
      return describeToolSelectionError(error);
    case 'invalidToolConfig':
      return `Configuração inválida para ${error.toolName}: ${error.reason}`;
  }
};
