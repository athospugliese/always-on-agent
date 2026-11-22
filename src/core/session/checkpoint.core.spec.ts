import { describe, expect, it } from 'vitest';
import { checkpointedEventIds, checkpointOf, onlyReadTools } from './checkpoint.core';

const isRead = (name: string): boolean => name === 'memory_read';

describe('onlyReadTools', () => {
  it('accepts turns without tools or with read tools only', () => {
    expect(onlyReadTools([{ role: 'user', content: 'oi' }], isRead)).toBe(true);
    expect(onlyReadTools([{ type: 'function_call', name: 'memory_read' }], isRead)).toBe(true);
    expect(onlyReadTools([{ type: 'function_call', name: 'send' }], isRead)).toBe(false);
  });
});

describe('checkpointedEventIds', () => {
  it('collects the events of the trailing checkpoints when they belong to the claimed batch', () => {
    const trailing = [checkpointOf('r', ['e1'], 2), checkpointOf('r', ['e1'], 1), null];
    expect([...checkpointedEventIds(trailing, ['e1', 'e2'])]).toEqual(['e1']);
  });

  it('ignores checkpoints of events outside the batch and unknown formats', () => {
    expect(checkpointedEventIds([checkpointOf('r', ['x'], 1)], ['e1']).size).toBe(0);
    expect(checkpointedEventIds([{ format: 2, runId: 'r', eventIds: ['e1'], turn: 1 }], ['e1']).size).toBe(0);
    expect(checkpointedEventIds([null, checkpointOf('r', ['e1'], 1)], ['e1']).size).toBe(0);
  });
});
