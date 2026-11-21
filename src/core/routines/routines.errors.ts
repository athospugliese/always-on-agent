import type { MemoryScopeKind } from '../memory/memory.core';
import type { MemoryAccessLevel } from './routine.core';

export type MemoryAccessError = Readonly<{ kind: 'writeDenied'; scope: MemoryScopeKind; level: MemoryAccessLevel }>;

export const describeMemoryAccessError = (error: MemoryAccessError): string =>
  `A rotina desta run não permite gravar na memória do escopo ${error.scope} (acesso ${error.level}).`;

export type RoutineDefinitionError =
  | Readonly<{ kind: 'noFrontmatter' }>
  | Readonly<{ kind: 'invalidYaml'; reason: string }>
  | Readonly<{ kind: 'invalidFields'; issues: ReadonlyArray<string> }>
  | Readonly<{ kind: 'emptyMessage' }>;

export const describeRoutineDefinitionError = (error: RoutineDefinitionError): string => {
  switch (error.kind) {
    case 'noFrontmatter':
      return 'O arquivo precisa começar com frontmatter entre linhas "---".';
    case 'invalidYaml':
      return `Frontmatter inválido: ${error.reason}`;
    case 'invalidFields':
      return `Campos inválidos no frontmatter: ${error.issues.join('; ')}`;
    case 'emptyMessage':
      return 'O corpo do arquivo (a mensagem inicial da rotina) está vazio.';
  }
};

export type RoutineImportError =
  | Readonly<{ kind: 'noDefaultTarget' }>
  | Readonly<{ kind: 'invalidSchedule'; message: string }>
  | Readonly<{ kind: 'neverFires' }>
  | Readonly<{ kind: 'toolsNotInAgent'; toolNames: ReadonlyArray<string> }>;

export const describeRoutineImportError = (error: RoutineImportError): string => {
  switch (error.kind) {
    case 'noDefaultTarget':
      return 'reply_to ou alert_to usam "default", mas DEFAULT_REPLY_TARGET não está definido.';
    case 'invalidSchedule':
      return `schedule inválido: ${error.message}`;
    case 'neverFires':
      return 'o schedule não tem nenhuma ocorrência futura.';
    case 'toolsNotInAgent':
      return `allowed_tools fora das tools do agente: ${error.toolNames.join(', ')}`;
  }
};
