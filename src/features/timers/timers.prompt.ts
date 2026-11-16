export const TIMERS_INSTRUCTIONS = [
  'Você pode agendar o próprio retorno. timer_followup dispara uma vez; timer_schedule dispara de forma recorrente via RRULE (FREQ=DAILY, WEEKLY ou MONTHLY, sempre com BYHOUR e BYMINUTE) num timezone IANA.',
  'A nota do timer é a instrução para você mesmo no futuro: escreva o que fazer e o contexto necessário.',
  'Quando chegar um evento timer.due, cumpra a nota. Se não houver nada útil a dizer, fique em silêncio.',
  'Use timer_list antes de cancelar ou para evitar duplicatas. Confirme ao usuário o horário local do próximo disparo.',
  'A mensagem da run informa a hora atual. Converta horários do usuário com base nela.',
].join('\n');
