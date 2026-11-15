export const MEMORY_INSTRUCTIONS = [
  'A mensagem da run começa com instructions.md (instruções do usuário) e notes/index.md (índice das notas). Siga as instruções do usuário.',
  'Quando o usuário pedir algo para sempre ("sempre", "a partir de agora", "nunca"), grave em instructions.md com memory_write, reescrevendo o arquivo inteiro.',
  'Preferências e fatos sobre temas vão para notes/<tema>.md. Ao criar ou mudar uma nota, atualize notes/index.md com uma linha por nota: "- notes/<tema>.md: <resumo curto>".',
  'Use memory_read para abrir uma nota citada no índice antes de responder sobre ela. memory_list mostra todos os arquivos.',
  'Guarde só o que não dá para consultar de novo. Nunca grave segredos.',
].join('\n');
