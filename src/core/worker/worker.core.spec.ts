import { describe, expect, it } from 'vitest';
import { maxAttemptsOf, planRunOutcome } from './worker.core';

const draft = { channel: 'discord', kind: 'message' as const, body: { address: 'c', text: 'oi' } };

describe('planRunOutcome', () => {
  it('commits drafts of a completed run', () => {
    const writes = [
      { path: 'notes/a.md', content: '1' },
      { path: 'notes/a.md', content: '2' },
    ];
    expect(planRunOutcome({ kind: 'completed', drafts: [draft], memoryWrites: writes, timerOps: [] }, 1, 3)).toEqual({
      kind: 'commit',
      drafts: [draft],
      memoryWrites: [{ path: 'notes/a.md', content: '2' }],
      timerOps: [],
      note: null,
    });
  });

  it('retries timeouts until the attempt budget is spent', () => {
    const timeout = { kind: 'failed' as const, failure: 'modelTimeout' as const, reason: 'slow' };
    expect(planRunOutcome(timeout, 2, 3)).toEqual({ kind: 'retry', reason: 'modelTimeout: slow' });
    expect(planRunOutcome(timeout, 3, 3)).toEqual({ kind: 'fail', reason: 'modelTimeout: slow' });
  });

  it('retries model behavior errors once', () => {
    const behavior = { kind: 'failed' as const, failure: 'modelBehavior' as const, reason: 'bad json' };
    expect(planRunOutcome(behavior, 1, 3).kind).toBe('retry');
    expect(planRunOutcome(behavior, 2, 3).kind).toBe('fail');
  });

  it('closes refusals silently and fails max turns without retry', () => {
    expect(planRunOutcome({ kind: 'failed', failure: 'modelRefusal', reason: 'no' }, 1, 3)).toEqual({
      kind: 'commit',
      drafts: [],
      memoryWrites: [],
      timerOps: [],
      note: 'modelRefusal: no',
    });
    expect(planRunOutcome({ kind: 'failed', failure: 'maxTurns', reason: '10' }, 1, 3).kind).toBe('fail');
  });
});

describe('maxAttemptsOf', () => {
  it('returns the highest attempt count of a batch', () => {
    expect(maxAttemptsOf([1, 3, 2])).toBe(3);
    expect(maxAttemptsOf([])).toBe(0);
  });
});
