import { err, ok, type Result } from '../shared/result';
import type { EventInput, InboxEvent, ReplyTarget } from './inbox.types';

export type RunInput = Readonly<{ text: string; replyTo: ReplyTarget | null; eventIds: ReadonlyArray<string> }>;

export type BuildRunInputError =
  | Readonly<{ kind: 'emptyBatch' }>
  | Readonly<{ kind: 'unknownEventKind'; eventId: string; eventKind: string }>
  | Readonly<{ kind: 'invalidPayload'; eventId: string; reason: string }>;

export type DescribeEvent = (event: InboxEvent) => Result<EventInput, BuildRunInputError>;

const formatLine = (event: InboxEvent, input: EventInput): string =>
  `[${event.createdAt.toISOString()}] ${event.kind}: ${input.text}`;

export const orderBatch = (events: ReadonlyArray<InboxEvent>): ReadonlyArray<InboxEvent> =>
  [...events].sort(
    (left, right) => left.createdAt.getTime() - right.createdAt.getTime() || left.id.localeCompare(right.id),
  );

export const buildRunInput = (
  events: ReadonlyArray<InboxEvent>,
  describe: DescribeEvent,
): Result<RunInput, BuildRunInputError> => {
  if (events.length === 0) {
    return err({ kind: 'emptyBatch' });
  }
  const ordered = orderBatch(events);
  const lines: string[] = [];
  let replyTo: ReplyTarget | null = null;
  for (const event of ordered) {
    const described = describe(event);
    if (!described.ok) {
      return described;
    }
    lines.push(formatLine(event, described.value));
    replyTo = described.value.replyTo ?? replyTo;
  }
  return ok({
    text: ['Novos eventos desde a última run:', ...lines].join('\n'),
    replyTo,
    eventIds: ordered.map((event) => event.id),
  });
};
