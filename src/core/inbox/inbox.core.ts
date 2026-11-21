import type { AgentIdentity } from '../agents/agents.core';
import { APPROVAL_DECIDED } from '../approval/approval.core';
import { collectResults, err, ok, type Result } from '../shared/result';
import {
  SUPPORTED_SCHEMA_VERSIONS,
  type EventInput,
  type EventScope,
  type InboxEvent,
  type InboxKey,
  type IncomingMessage,
  type NewEvent,
  type ReplyTarget,
} from './inbox.types';
import type { BuildRunInputError } from './inbox.errors';
import type { EventId, PersonId } from '../shared/ids';

export const inboxKeyOf = (scope: EventScope): InboxKey => ({
  agentId: scope.agentId,
  conversationId: scope.conversationId,
});

export const inboxKeyText = (key: InboxKey): string => `${key.agentId}:${key.conversationId}`;

export const runJobId = (key: InboxKey): string => `run-${key.agentId}-${key.conversationId}`;

export const RUN_PRIORITY = { person: 1, recovery: 5, routine: 10 } as const;

export type RunPriority = (typeof RUN_PRIORITY)[keyof typeof RUN_PRIORITY];

export const runPriorityOf = (event: Pick<NewEvent, 'kind' | 'scope'>): RunPriority =>
  event.kind === APPROVAL_DECIDED || event.scope.personId !== null ? RUN_PRIORITY.person : RUN_PRIORITY.routine;

export const sameInboxKey = (left: InboxKey, right: InboxKey): boolean =>
  left.agentId === right.agentId && left.conversationId === right.conversationId;

export const isSupportedSchemaVersion = (schemaVersion: number): boolean =>
  SUPPORTED_SCHEMA_VERSIONS.includes(schemaVersion);

export const personOfBatch = (events: ReadonlyArray<InboxEvent>): PersonId | null =>
  events.find((event) => event.scope.personId !== null)?.scope.personId ?? null;

export const eventOfIncoming = (
  message: IncomingMessage,
  agent: AgentIdentity,
  linkedPersonId: PersonId | null,
): NewEvent => message.toEvent(agent, linkedPersonId ?? message.fallbackPersonId);

export type RunInput = Readonly<{ text: string; replyTo: ReplyTarget | null; eventIds: ReadonlyArray<EventId> }>;

export type DescribeEvent = (event: InboxEvent) => Result<EventInput, BuildRunInputError>;

export const eventTimeHeader = (at: Date, timezone: string): string =>
  `${at.toISOString()} · ${at.toLocaleString('pt-BR', { timeZone: timezone })} ${timezone}`;

const formatLine = (event: InboxEvent, input: EventInput, timezone: string): string =>
  `[${eventTimeHeader(event.createdAt, timezone)}] ${event.kind}: ${input.text}`;

export const orderBatch = (events: ReadonlyArray<InboxEvent>): ReadonlyArray<InboxEvent> =>
  [...events].sort(
    (left, right) => left.createdAt.getTime() - right.createdAt.getTime() || left.id.localeCompare(right.id),
  );

export const buildRunInput = (
  events: ReadonlyArray<InboxEvent>,
  describe: DescribeEvent,
  timezone: string,
  now: Date,
): Result<RunInput, BuildRunInputError> => {
  if (events.length === 0) {
    return err({ kind: 'emptyBatch' });
  }
  const ordered = orderBatch(events);
  const unsupported = ordered.find((event) => !isSupportedSchemaVersion(event.schemaVersion));
  if (unsupported !== undefined) {
    return err({
      kind: 'unsupportedSchemaVersion',
      eventId: unsupported.id,
      schemaVersion: unsupported.schemaVersion,
    });
  }
  const described = collectResults(ordered.map(describe));
  if (!described.ok) {
    return described;
  }
  const inputs = described.value;
  const lines = ordered.map((event, index) =>
    formatLine(event, inputs[index] ?? { text: '', replyTo: null }, timezone),
  );
  const replyTo: ReplyTarget | null = inputs.findLast((input) => input.replyTo !== null)?.replyTo ?? null;
  return ok({
    text: ['Novos eventos desde a última run:', ...lines, `Agora: ${eventTimeHeader(now, timezone)}`].join('\n'),
    replyTo,
    eventIds: ordered.map((event) => event.id),
  });
};
