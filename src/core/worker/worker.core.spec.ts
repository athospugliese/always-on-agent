import { describe, expect, it } from 'vitest';
import {
  decodePendingState,
  housekeepingBatch,
  isHousekeeping,
  maxAttemptsOf,
  planAbort,
  planDeferral,
  planRunOutcome,
  planSessionState,
  taskPathsOf,
} from './worker.core';
import { agentIdOf, agentVersionIdOf, approvalIdOf, conversationIdOf, orgIdOf, personIdOf } from '../shared/ids';

const draft = { channel: 'discord', kind: 'message' as const, body: { address: 'c', text: 'oi' } };

describe('planRunOutcome', () => {
  it('commits drafts of a completed run', () => {
    const writes = [
      { path: 'notes/a.md', content: '1' },
      { path: 'notes/a.md', content: '2' },
    ];
    expect(planRunOutcome({ kind: 'completed', drafts: [draft], memoryWrites: writes, deliveryWrites: writes, timerOps: [] }, 1, 3)).toEqual({
      kind: 'commit',
      drafts: [draft],
      memoryWrites: [{ path: 'notes/a.md', content: '2' }],
      deliveryWrites: [{ path: 'notes/a.md', content: '2' }],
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
      deliveryWrites: [],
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

describe('deferral', () => {
  it('creates approvals with expiry, asks on the reply channel and encodes the pending call ids', () => {
    const plan = planDeferral(
      'STATE',
      [{ callId: 'c1', toolName: 'webhook_post', arguments: { webhook: 'w', content: 'x' } }],
      [approvalIdOf('ap1')],
      { channel: 'discord', address: 'chan' },
      new Date('2026-11-15T20:00:00Z'),
      60_000,
      (request) => `aprovar ${request.toolName}?`,
      agentVersionIdOf('version-1'),
    );
    expect(plan.approvals).toEqual([
      {
        id: 'ap1',
        callId: 'c1',
        toolName: 'webhook_post',
        arguments: { webhook: 'w', content: 'x' },
        expiresAt: new Date('2026-11-15T20:01:00Z'),
      },
    ]);
    expect(plan.drafts).toEqual([
      {
        channel: 'discord',
        kind: 'approval_request',
        body: { address: 'chan', text: 'aprovar webhook_post?', approvalId: 'ap1' },
      },
    ]);
    expect(decodePendingState(plan.pendingState)).toEqual({
      state: 'STATE',
      callIds: ['c1'],
      replyTo: { channel: 'discord', address: 'chan' },
      agentVersionId: 'version-1',
      routineId: null,
      deliveryWrites: [],
    });
  });

  it('reads pending state written before routines existed', () => {
    const legacy = JSON.stringify({ state: 'S', callIds: [], replyTo: null, agentVersionId: 'v1' });
    expect(decodePendingState(legacy)?.routineId).toBeNull();
  });

  it('rejects malformed pending state', () => {
    expect(decodePendingState('nope')).toBeNull();
    expect(decodePendingState('{"state":1}')).toBeNull();
    expect(decodePendingState('{"state":"s","callIds":[],"replyTo":{"channel":1}}')).toBeNull();
  });

  it('rejects pending state saved without the agent version', () => {
    expect(decodePendingState('{"state":"s","callIds":["c1"],"replyTo":null}')).toBeNull();
  });
});

describe('planAbort', () => {
  it('retries a crashed run until the attempt budget is spent', () => {
    expect(planAbort(1, 3)).toEqual({ kind: 'retry' });
    expect(planAbort(3, 3)).toEqual({ kind: 'fail' });
  });
});

describe('planSessionState', () => {
  const run = { deferredState: null, pause: null, resuming: false, clearsPause: false };

  it('leaves a plain run alone', () => {
    expect(planSessionState(run)).toBeNull();
  });

  it('waits for approval when the run deferred, even if it was resuming or releasing a pause', () => {
    expect(planSessionState({ ...run, deferredState: 'state', resuming: true, clearsPause: true })).toEqual({
      status: 'awaiting_approval',
      pendingState: 'state',
      pauseReason: null,
    });
  });

  it('pauses a resumed run that hit the budget, without leaving the pending state behind', () => {
    expect(planSessionState({ ...run, pause: 'monthly', resuming: true })).toEqual({
      status: 'paused',
      pendingState: null,
      pauseReason: 'monthly',
    });
  });

  it('reactivates the session after a resume or a released pause', () => {
    const active = { status: 'active', pendingState: null, pauseReason: null };
    expect(planSessionState({ ...run, resuming: true })).toEqual(active);
    expect(planSessionState({ ...run, clearsPause: true })).toEqual(active);
  });
});

describe('taskPathsOf', () => {
  it('collects the task paths of the follow-ups in the batch, once each', () => {
    const due = (task: string | null) => ({
      kind: 'timer.due',
      payload: { timerId: 't', timerKind: 'followup', dueAt: '2026-01-05T12:00:00.000Z', note: 'n', replyTo: null, task },
    });
    expect(
      taskPathsOf([due('tasks/a.md'), due('tasks/a.md'), due(null), due('notes/x.md'), { kind: 'message.received', payload: {} }]),
    ).toEqual(['tasks/a.md']);
  });
});

describe('housekeepingBatch', () => {
  const scope = (personId: string | null) => ({
    orgId: orgIdOf('o'),
    agentId: agentIdOf('a'),
    conversationId: conversationIdOf('c'),
    personId: personId === null ? null : personIdOf(personId),
  });

  it('runs one kind of chore for one person at a time', () => {
    const compact = { kind: 'session.compact', scope: scope(null) };
    const extractA = { kind: 'memory.extract', scope: scope('a') };
    const extractB = { kind: 'memory.extract', scope: scope('b') };
    const extractA2 = { kind: 'memory.extract', scope: scope('a') };
    expect(housekeepingBatch([extractA, compact, extractB, extractA2])).toEqual([extractA, extractA2]);
    expect(housekeepingBatch([compact, extractA])).toEqual([compact]);
    expect(housekeepingBatch([])).toEqual([]);
    expect(isHousekeeping(compact) && isHousekeeping(extractA)).toBe(true);
    expect(isHousekeeping({ kind: 'message.received' })).toBe(false);
  });
});
