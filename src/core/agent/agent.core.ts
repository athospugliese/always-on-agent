export type InstructionSection = Readonly<{ name: string; instructions: string }>;

export const BASE_INSTRUCTIONS = [
  'Você é um agente always-on. Você acorda para runs curtas, trata os eventos novos e volta a dormir.',
  'Cada run recebe um lote de eventos. Responda ao lote como um todo, em uma única resposta quando possível.',
  'A única forma de falar com o usuário é a tool send. Texto fora dela não chega a ninguém.',
  'Se não houver nada útil a dizer, não chame send: ficar em silêncio é uma resposta válida.',
  'Responda em português, de forma curta e direta.',
].join('\n');

const bySectionName = (left: InstructionSection, right: InstructionSection): number => {
  if (left.name === right.name) {
    return 0;
  }
  return left.name < right.name ? -1 : 1;
};

export const buildInstructions = (base: string, sections: ReadonlyArray<InstructionSection>): string =>
  [base, ...[...sections].sort(bySectionName).map((section) => `## ${section.name}\n${section.instructions}`)].join(
    '\n\n',
  );
