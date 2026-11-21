import { describe, expect, it } from 'vitest';
import { distinctDrafts, planAbortedRun, planGuardOutcome } from './guard-outcome.core';

const limits = { perRunUsd: 0.25, monthlyUsd: 10, autoReleases: 2 };
const base = { releaseNotices: [], monthSpentBeforeUsd: 0, runCostUsd: 0.01 };

describe('planGuardOutcome', () => {
  it('completes a run the guard never stopped', () => {
    expect(planGuardOutcome({ ...base, stop: null }, limits)).toEqual({
      notices: [],
      pause: null,
      outcome: 'completed',
      label: 'done',
      dropRepeatedDrafts: false,
    });
  });

  it('pauses the conversation when the budget stopped the run', () => {
    const outcome = planGuardOutcome({ ...base, stop: { kind: 'paused', reason: 'monthly', spentUsd: 10 } }, limits);
    expect(outcome).toMatchObject({ pause: 'monthly', outcome: 'paused' });
    expect(outcome.notices).toHaveLength(1);
  });

  it('keeps the conversation active and explains a loop stop', () => {
    const outcome = planGuardOutcome(
      { ...base, stop: { kind: 'loop', loop: { kind: 'stop', reason: 'repeatedCall', toolName: 'memory_list', repeats: 5 } } },
      limits,
    );
    expect(outcome).toMatchObject({ pause: null, outcome: 'stopped', label: 'stopped reason=repeatedCall', dropRepeatedDrafts: true });
    expect(outcome.notices[0]).toContain('`memory_list` se repetiu 5 vezes');
  });
});

describe('distinctDrafts', () => {
  it('keeps the first of identical drafts and every different one', () => {
    const draft = (text: string) => ({ channel: 'discord', kind: 'message' as const, body: { address: 'c', text } });
    expect(distinctDrafts([draft('a'), draft('a'), draft('b'), draft('a')])).toEqual([draft('a'), draft('b')]);
  });
});

describe('planAbortedRun', () => {
  it('pauses a run aborted by time and puts its events back in the inbox', () => {
    expect(planAbortedRun('duration', 0.01, limits)).toMatchObject({ events: 'release', pause: 'duration', outcome: 'paused' });
  });

  it('cancels the events of a run stopped by the person and keeps the conversation active', () => {
    expect(planAbortedRun('stop', 0.01, limits)).toMatchObject({ events: 'cancel', pause: null, outcome: 'stopped' });
  });

  it('rejects an approved action whose resumed run timed out, instead of pausing without the pending state', () => {
    expect(planAbortedRun('duration', 0.01, limits, true)).toMatchObject({ events: 'done', pause: null, outcome: 'failed' });
  });
});
