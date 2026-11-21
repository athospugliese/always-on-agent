import { z } from 'zod';
import { APPROVAL_DECIDED } from '../approval/approval.core';
import { MESSAGE_RECEIVED, type InboxEvent } from '../inbox/inbox.types';
import { TIMER_DUE } from '../scheduler/scheduler.core';
import { MEMORY_DREAM as MEMORY_DREAM_KIND } from '../memory/dream.core';
import type { RunInitiator } from './usage.core';
import { routineIdOf } from '../shared/ids';

const routineOccurrenceSchema = z.object({
  routineId: z.uuid().transform(routineIdOf),
  dueAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
});

export type RoutineOccurrence = Readonly<z.infer<typeof routineOccurrenceSchema>>;

const occurrenceOfEvent = (event: InboxEvent): RoutineOccurrence | null => {
  if (event.kind !== TIMER_DUE && event.kind !== MEMORY_DREAM_KIND) {
    return null;
  }
  const parsed = routineOccurrenceSchema.safeParse(event.payload);
  return parsed.success ? parsed.data : null;
};

export const isRoutineEvent = (event: InboxEvent): boolean => occurrenceOfEvent(event) !== null;

export const routineOccurrenceOf = (events: ReadonlyArray<InboxEvent>): RoutineOccurrence | null => {
  for (const event of events) {
    const occurrence = occurrenceOfEvent(event);
    if (occurrence !== null) {
      return occurrence;
    }
  }
  return null;
};

export const oneRoutineOccurrence = (
  events: ReadonlyArray<InboxEvent>,
): Readonly<{ batch: ReadonlyArray<InboxEvent>; deferred: ReadonlyArray<InboxEvent> }> => {
  const first = events.find(isRoutineEvent);
  return {
    batch: events.filter((event) => !isRoutineEvent(event) || event === first),
    deferred: events.filter((event) => isRoutineEvent(event) && event !== first),
  };
};

const PERSON_KINDS: ReadonlySet<string> = new Set([MESSAGE_RECEIVED, APPROVAL_DECIDED]);

export const initiatorOf = (events: ReadonlyArray<InboxEvent>): RunInitiator => {
  const person = events.find((event) => PERSON_KINDS.has(event.kind) && event.scope.personId !== null);
  if (person !== undefined) {
    return { kind: 'person', id: person.scope.personId };
  }
  const routine = routineOccurrenceOf(events);
  return routine === null ? { kind: 'system', id: null } : { kind: 'routine', id: routine.routineId };
};
