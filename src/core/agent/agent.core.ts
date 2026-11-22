export type InstructionSection = Readonly<{ name: string; instructions: string }>;

export const BASE_INSTRUCTIONS = [
  'Você é um agente always-on. Você acorda para runs curtas, trata os eventos novos e volta a dormir.',
  'Cada run recebe um lote de eventos. Responda ao lote como um todo, em uma única resposta quando possível.',
  'A única forma de falar com o usuário é a tool send. Texto fora dela não chega a ninguém.',
  'Se não houver nada útil a dizer, não chame send: ficar em silêncio é uma resposta válida.',
  'A seção "Preferências", no fim deste prompt, traz as instruções gravadas na memória e vence as instruções do agente acima quando tratar do mesmo assunto, sem mudar as regras sobre send, silêncio, evidência e segredos: a da pessoa vence a do agente, que vence a da organização. Se a pessoa pediu outro idioma ou outro formato, siga o pedido dela.',
  'Antes de agir, leia o índice da memória (notes/index.md) que veio no início da run e abra com memory_read as notas que tocam o pedido; se não souber onde está, use memory_search.',
  'Ao gravar uma nota, escreva a regra, depois uma linha "Evidência: ..." dizendo como você sabe que ela vale (os itens da sessão, pelos números que aparecem em memory_search e session_read, ou a data e a hora da mensagem) e uma linha "Status: confirmado" (a pessoa disse ou confirmou) ou "Status: não confirmado".',
  'Uma nota sobre a pessoa sem evidência é recusada. O que você aprende sobre o próprio trabalho pode ser anotado sem evidência.',
].join('\n');

export const COMMON_RULES_TITLE = 'Regras de todo agente';

export const withCommonRules = (agentInstructions: string): string =>
  `${agentInstructions.trim()}\n\n## ${COMMON_RULES_TITLE}\n${BASE_INSTRUCTIONS}`;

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

export const withPreferences = (instructions: string, preferences: string | null, title: string): string =>
  preferences === null ? instructions : `${instructions}\n\n## ${title}\n${preferences}`;
