import { z } from 'zod';
import type { EventInput, InboxEvent } from '../../core/inbox/inbox.types';
import type { EventDescribeError } from '../../core/registry/event.router';
import { err, ok, type Result } from '../../core/shared/result';

export type DueAtInput = Readonly<{ inMinutes: number | null; at: string | null }>;

export type DueAtError = Readonly<{ kind: 'missingWhen' }> | Readonly<{ kind: 'invalidDate'; value: string }>;

export const resolveDueAt = (input: DueAtInput, now: Date): Result<Date, DueAtError> => {
  if (input.at !== null) {
    const parsed = new Date(input.at);
    return Number.isNaN(parsed.getTime()) || !/[zZ]|[+-]\d{2}:?\d{2}$/.test(input.at)
      ? err({ kind: 'invalidDate', value: input.at })
      : ok(parsed);
  }
  if (input.inMinutes !== null) {
    return ok(new Date(now.getTime() + input.inMinutes * 60_000));
  }
  return err({ kind: 'missingWhen' });
};

export const describeDueAtError = (error: DueAtError): string => {
  switch (error.kind) {
    case 'missingWhen':
      return 'Informe in_minutes ou at.';
    case 'invalidDate':
      return `Data inválida: ${error.value}. Use ISO 8601 com offset, como 2026-11-16T09:00:00-03:00.`;
  }
};

const timerDuePayload = z.object({
  timerId: z.string(),
  timerKind: z.enum(['followup', 'schedule']),
  dueAt: z.string(),
  note: z.string(),
  replyTo: z.object({ channel: z.string(), address: z.string() }).nullable(),
  routineId: z.string().optional(),
});

export const describeTimerDue = (event: InboxEvent): Result<EventInput, EventDescribeError> => {
  const parsed = timerDuePayload.safeParse(event.payload);
  if (!parsed.success) {
    return err({
      kind: 'invalidPayload',
      eventId: event.id,
      reason: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    });
  }
  const { timerId, timerKind, dueAt, note, replyTo, routineId } = parsed.data;
  if (routineId !== undefined) {
    return ok({ text: `rotina agendada para ${dueAt}. Mensagem da rotina: ${JSON.stringify(note)}`, replyTo });
  }
  return ok({
    text: `${timerKind} ${timerId} venceu (previsto para ${dueAt}). Nota que você deixou: ${JSON.stringify(note)}`,
    replyTo,
  });
};
