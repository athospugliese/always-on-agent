import { collectResults, err, ok, type Result } from '../shared/result';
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
  const described = collectResults(ordered.map(describe));
  if (!described.ok) {
    return described;
  }
  const inputs = described.value;
  const lines = ordered.map((event, index) => formatLine(event, inputs[index] ?? { text: '', replyTo: null }));
  const replyTo: ReplyTarget | null = inputs.findLast((input) => input.replyTo !== null)?.replyTo ?? null;
  return ok({
    text: ['Novos eventos desde a última run:', ...lines].join('\n'),
    replyTo,
    eventIds: ordered.map((event) => event.id),
  });
};
