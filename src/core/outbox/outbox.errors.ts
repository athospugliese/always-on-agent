export type SendError =
  | Readonly<{ kind: 'emptyText' }>
  | Readonly<{ kind: 'noReplyTarget' }>
  | Readonly<{ kind: 'tooLong'; length: number; maxLength: number }>;

export const describeSendError = (error: SendError): string => {
  switch (error.kind) {
    case 'emptyText':
      return 'A mensagem está vazia. Envie um texto com conteúdo.';
    case 'noReplyTarget':
      return 'Não há destino para responder nesta run. Fique em silêncio.';
    case 'tooLong':
      return `A mensagem tem ${String(error.length)} caracteres; o limite é ${String(error.maxLength)}. Encurte ou divida em mais de um send.`;
  }
};
