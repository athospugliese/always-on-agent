import type { EventId } from '../shared/ids';

export type EventDescribeError = Readonly<{ kind: 'invalidPayload'; eventId: EventId; reason: string }>;

export type BuildRunInputError =
  | Readonly<{ kind: 'emptyBatch' }>
  | Readonly<{ kind: 'unknownEventKind'; eventId: EventId; eventKind: string }>
  | Readonly<{ kind: 'invalidPayload'; eventId: EventId; reason: string }>
  | Readonly<{ kind: 'unsupportedSchemaVersion'; eventId: EventId; schemaVersion: number }>;

export const describeInputError = (error: BuildRunInputError): string => {
  switch (error.kind) {
    case 'emptyBatch':
      return 'empty batch';
    case 'unknownEventKind':
      return `unknown event kind ${error.eventKind} (event ${error.eventId})`;
    case 'invalidPayload':
      return `invalid payload for event ${error.eventId}: ${error.reason}`;
    case 'unsupportedSchemaVersion':
      return `unsupported schema version ${String(error.schemaVersion)} (event ${error.eventId})`;
  }
};
