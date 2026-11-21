import { describe, expect, it } from 'vitest';
import { eventIdOf } from '../shared/ids';
import { describeInputError } from './inbox.errors';

describe('describeInputError', () => {
  const eventId = eventIdOf('e1');

  it('names the event and what is wrong with it', () => {
    expect(describeInputError({ kind: 'emptyBatch' })).toBe('empty batch');
    expect(describeInputError({ kind: 'unknownEventKind', eventId, eventKind: 'mystery' })).toBe(
      'unknown event kind mystery (event e1)',
    );
    expect(describeInputError({ kind: 'invalidPayload', eventId, reason: 'text: Required' })).toBe(
      'invalid payload for event e1: text: Required',
    );
    expect(describeInputError({ kind: 'unsupportedSchemaVersion', eventId, schemaVersion: 9 })).toBe(
      'unsupported schema version 9 (event e1)',
    );
  });
});
