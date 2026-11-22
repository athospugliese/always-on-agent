export type ProfileError =
  | Readonly<{ kind: 'noFrontmatter' }>
  | Readonly<{ kind: 'invalidFields'; reason: string }>
  | Readonly<{ kind: 'invalidTimezone'; timezone: string }>;

export const describeProfileError = (error: ProfileError): string => {
  switch (error.kind) {
    case 'noFrontmatter':
      return 'profile.md precisa de frontmatter entre linhas "---", por exemplo "timezone: America/Sao_Paulo".';
    case 'invalidFields':
      return `Frontmatter inválido em profile.md: ${error.reason}`;
    case 'invalidTimezone':
      return `Fuso inválido em profile.md: ${error.timezone}. Use um nome IANA, como America/Sao_Paulo.`;
  }
};

export class MemoryConflictError extends Error {
  constructor(readonly paths: ReadonlyArray<string>) {
    super(`Memória gravada por outra run desde a leitura: ${paths.join(', ')}`);
    this.name = 'MemoryConflictError';
  }
}

export type MemoryError =
  | Readonly<{ kind: 'invalidPath'; path: string }>
  | Readonly<{ kind: 'readOnlyPath'; path: string }>
  | Readonly<{ kind: 'tooLarge'; length: number; maxLength: number }>
  | Readonly<{ kind: 'secretDetected' }>
  | Readonly<{ kind: 'invalidProfile'; reason: string }>
  | Readonly<{ kind: 'missingEvidence'; path: string }>;

export const NOTE_EXAMPLE = 'Torce para o Bahia.\nEvidência: mensagem de 21/11/2026 às 19:53.\nStatus: confirmado';

export const describeMemoryError = (error: MemoryError): string => {
  switch (error.kind) {
    case 'invalidPath':
      return `Path inválido: ${error.path}. Use minúsculas, sem "..", terminando em .md.`;
    case 'readOnlyPath':
      return `Sem permissão de escrita em ${error.path}. Só instructions.md, profile.md, notes/<nome>.md e tasks/<nome>.md podem ser gravados.`;
    case 'tooLarge':
      return `Conteúdo com ${String(error.length)} caracteres; o limite é ${String(error.maxLength)}. Resuma.`;
    case 'secretDetected':
      return 'O conteúdo parece ter um segredo (chave, token ou webhook). Não grave segredos na memória.';
    case 'invalidProfile':
      return error.reason;
    case 'missingEvidence':
      return `Nota sobre a pessoa sem evidência em ${error.path}. Grave de novo no formato, com as duas linhas no começo da linha:\n${NOTE_EXAMPLE}`;
  }
};
