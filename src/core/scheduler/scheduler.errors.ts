export type RecurrenceError =
  | Readonly<{ kind: 'invalidTimezone'; timezone: string }>
  | Readonly<{ kind: 'invalidRrule'; rrule: string; reason: string }>
  | Readonly<{ kind: 'unsupportedFrequency'; rrule: string }>;

export const describeRecurrenceError = (error: RecurrenceError): string => {
  switch (error.kind) {
    case 'invalidTimezone':
      return `Timezone inválido: ${error.timezone}. Use um nome IANA, como America/Sao_Paulo.`;
    case 'invalidRrule':
      return `RRULE inválida (${error.rrule}): ${error.reason}.`;
    case 'unsupportedFrequency':
      return `Frequência não suportada em ${error.rrule}. Use FREQ=DAILY, WEEKLY ou MONTHLY.`;
  }
};

export type TimerError =
  | Readonly<{ kind: 'emptyNote' }>
  | Readonly<{ kind: 'tooSoon'; minimumMs: number }>
  | Readonly<{ kind: 'tooManyTimers'; limit: number }>
  | Readonly<{ kind: 'neverFires' }>
  | Readonly<{ kind: 'notFound'; timerId: string }>
  | Readonly<{ kind: 'recurrence'; message: string }>;

export const describeTimerError = (error: TimerError): string => {
  switch (error.kind) {
    case 'emptyNote':
      return 'Informe uma nota dizendo o que fazer quando o timer vencer.';
    case 'tooSoon':
      return `O follow-up precisa ser pelo menos ${String(error.minimumMs / 60_000)} min no futuro.`;
    case 'tooManyTimers':
      return `Limite de ${String(error.limit)} timers ativos atingido. Cancele algum antes.`;
    case 'neverFires':
      return 'A regra nunca dispara no futuro.';
    case 'notFound':
      return `Timer ${error.timerId} não encontrado entre os ativos.`;
    case 'recurrence':
      return error.message;
  }
};
