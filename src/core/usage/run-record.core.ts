import { z } from 'zod';
import { APPROVAL_DECIDED } from '../approval/approval.core';
import { MESSAGE_RECEIVED, type InboxEvent } from '../inbox/inbox.types';
import { TIMER_DUE } from '../scheduler/scheduler.core';
import type { RunInitiator } from './usage.core';

const routineDueSchema = z.object({ routineId: z.uuid(), dueAt: z.iso.datetime({ offset: true }) });

export type RoutineOccurrence = Readonly<{ routineId: string; dueAt: Date }>;

export const routineOccurrenceOf = (events: ReadonlyArray<InboxEvent>): RoutineOccurrence | null => {
  for (const event of events) {
    if (event.kind !== TIMER_DUE) {
      continue;
    }
    const parsed = routineDueSchema.safeParse(event.payload);
    if (parsed.success) {
      return { routineId: parsed.data.routineId, dueAt: new Date(parsed.data.dueAt) };
    }
  }
  return null;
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
