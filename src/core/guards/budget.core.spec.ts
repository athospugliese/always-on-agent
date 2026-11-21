import { describe, expect, it } from 'vitest';
import type { InboxEvent } from '../inbox/inbox.types';
import {
  budgetNoticeDrafts,
  crossedMonthlyWarning,
  decideModelCall,
  formatUsd,
  hasContinueCommand,
  isContinueCommand,
  runBudgetNotices,
  startOfUtcMonth,
} from './budget.core';

const limits = { perRunUsd: 0.25, monthlyUsd: 10, autoReleases: 2 };
const check = { runSpentUsd: 0, monthSpentBeforeUsd: 0, releasesUsed: 0, monthlyWaived: false };

describe('decideModelCall', () => {
  it('proceeds under the per-response cap', () => {
    expect(decideModelCall({ ...check, runSpentUsd: 0.2 }, limits)).toEqual({ kind: 'proceed' });
  });

  it('releases automatically the first two times the response hits the cap', () => {
    expect(decideModelCall({ ...check, runSpentUsd: 0.25 }, limits)).toEqual({ kind: 'autoRelease', release: 1, spentUsd: 0.25 });
    expect(decideModelCall({ ...check, runSpentUsd: 0.3, releasesUsed: 1 }, limits)).toEqual({ kind: 'proceed' });
    expect(decideModelCall({ ...check, runSpentUsd: 0.5, releasesUsed: 1 }, limits)).toEqual({ kind: 'autoRelease', release: 2, spentUsd: 0.5 });
  });

  it('pauses the third time the response hits the cap', () => {
    expect(decideModelCall({ ...check, runSpentUsd: 0.75, releasesUsed: 2 }, limits)).toEqual({
      kind: 'pause',
      reason: 'response',
      spentUsd: 0.75,
    });
  });

  it('pauses before calling the model when the monthly budget is spent', () => {
    expect(decideModelCall({ ...check, monthSpentBeforeUsd: 10 }, limits)).toEqual({ kind: 'pause', reason: 'monthly', spentUsd: 10 });
    expect(decideModelCall({ ...check, monthSpentBeforeUsd: 9.9, runSpentUsd: 0.1 }, limits).kind).toBe('pause');
  });

  it('ignores the monthly budget for a run released by continue', () => {
    expect(decideModelCall({ ...check, monthSpentBeforeUsd: 50, monthlyWaived: true }, limits)).toEqual({ kind: 'proceed' });
  });
});

describe('crossedMonthlyWarning', () => {
  it('warns only on the run that crosses 80% of the monthly budget', () => {
    expect(crossedMonthlyWarning(7.9, 0.2, limits)).toBe(true);
    expect(crossedMonthlyWarning(8.1, 0.2, limits)).toBe(false);
    expect(crossedMonthlyWarning(7, 0.2, limits)).toBe(false);
  });
});

describe('startOfUtcMonth', () => {
  it('returns midnight of the first day of the UTC month', () => {
    expect(startOfUtcMonth(new Date('2026-11-21T02:30:00-03:00')).toISOString()).toBe('2026-11-01T00:00:00.000Z');
  });
});

describe('isContinueCommand', () => {
  const names = ['ferro', 'Ferro Bô'];

  it('accepts continue alone or after a name of the agent', () => {
    expect(isContinueCommand('continue', names)).toBe(true);
    expect(isContinueCommand('  Continue! ', names)).toBe(true);
    expect(isContinueCommand('/continue', names)).toBe(true);
    expect(isContinueCommand('ferro continue', names)).toBe(true);
    expect(isContinueCommand('@Ferro Bô, continue', names)).toBe(true);
  });

  it('rejects sentences that only mention continue', () => {
    expect(isContinueCommand('não continue', names)).toBe(false);
    expect(isContinueCommand('pode continue', names)).toBe(false);
    expect(isContinueCommand('continue amanhã', names)).toBe(false);
    expect(isContinueCommand('arquivista continue', names)).toBe(false);
    expect(isContinueCommand('', names)).toBe(false);
  });
});

describe('hasContinueCommand', () => {
  const event = (kind: string, payload: unknown): InboxEvent => ({
    id: 'e1',
    scope: { orgId: 'o', agentId: 'a', conversationId: 'c', personId: null },
    source: 'discord',
    sourceId: 's1',
    kind,
    schemaVersion: 2,
    payload,
    attempts: 0,
    createdAt: new Date('2026-11-21T10:00:00Z'),
  });

  it('finds a continue message among pending events', () => {
    expect(hasContinueCommand([event('message.received', { text: 'oi' }), event('message.received', { text: 'continue' })], [])).toBe(true);
  });

  it('ignores other kinds and malformed payloads', () => {
    expect(hasContinueCommand([event('timer.due', { text: 'continue' }), event('message.received', { body: 'continue' })], [])).toBe(false);
  });
});

describe('runBudgetNotices', () => {
  it('lists the automatic releases, the pause and the monthly warning in order', () => {
    const notices = runBudgetNotices(
      { releaseNotices: ['liberação 1'], pause: { reason: 'response', spentUsd: 0.8 }, monthSpentBeforeUsd: 7.5, runCostUsd: 0.8 },
      limits,
    );
    expect(notices).toHaveLength(3);
    expect(notices[0]).toBe('liberação 1');
    expect(notices[1]).toContain('US$ 0,80');
    expect(notices[2]).toContain('80%');
  });

  it('is empty for a normal run', () => {
    expect(runBudgetNotices({ releaseNotices: [], pause: null, monthSpentBeforeUsd: 1, runCostUsd: 0.01 }, limits)).toEqual([]);
  });
});

describe('budgetNoticeDrafts', () => {
  it('sends the notices to the reply target, or nowhere without one', () => {
    expect(budgetNoticeDrafts(['aviso'], { channel: 'discord', address: 'chan' })).toEqual([
      { channel: 'discord', kind: 'message', body: { address: 'chan', text: 'aviso' } },
    ]);
    expect(budgetNoticeDrafts(['aviso'], null)).toEqual([]);
  });
});

describe('formatUsd', () => {
  it('shows cents, and more digits below one cent so tiny budgets stay readable', () => {
    expect(formatUsd(10)).toBe('US$ 10,00');
    expect(formatUsd(0.25)).toBe('US$ 0,25');
    expect(formatUsd(0.000187)).toBe('US$ 0,000187');
    expect(formatUsd(0)).toBe('US$ 0,00');
  });
});
