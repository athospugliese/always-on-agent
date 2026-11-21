import { describe, expect, it } from 'vitest';
import { err, ok } from '../shared/result';
import { idempotencyKeyFor, planDelivery, planSend } from './outbox.core';
import { describeSendError } from './outbox.errors';
import { outboxIdOf } from '../shared/ids';

const target = { channel: 'discord', address: 'chan-1' };

describe('planSend', () => {
  it('builds a draft addressed to the reply target', () => {
    expect(planSend('  oi  ', target, 2000)).toEqual(
      ok({ channel: 'discord', kind: 'message', body: { address: 'chan-1', text: 'oi' } }),
    );
  });

  it('rejects empty, too long and targetless messages', () => {
    expect(planSend('   ', target, 2000)).toEqual(err({ kind: 'emptyText' }));
    expect(planSend('abcdef', target, 5)).toEqual(err({ kind: 'tooLong', length: 6, maxLength: 5 }));
    expect(planSend('oi', null, 2000)).toEqual(err({ kind: 'noReplyTarget' }));
  });

  it('explains each error to the model', () => {
    expect(describeSendError({ kind: 'tooLong', length: 6, maxLength: 5 })).toContain('limite é 5');
  });
});

describe('idempotencyKeyFor', () => {
  it('derives a stable 25-char key from the outbox id', () => {
    const key = idempotencyKeyFor(outboxIdOf('0f8fad5b-d9cb-469f-a165-70867728950e'));
    expect(key).toBe('0f8fad5bd9cb469fa16570867');
    expect(key).toHaveLength(25);
    expect(idempotencyKeyFor(outboxIdOf('0f8fad5b-d9cb-469f-a165-70867728950e'))).toBe(key);
  });
});

describe('planDelivery', () => {
  it('marks success as sent', () => {
    expect(planDelivery(ok(undefined), 1, 5)).toEqual({ kind: 'markSent' });
  });

  it('retries transient errors until attempts run out', () => {
    const transient = err({ kind: 'transient' as const, reason: 'rate limited' });
    expect(planDelivery(transient, 2, 5)).toEqual({ kind: 'retryLater', reason: 'rate limited' });
    expect(planDelivery(transient, 5, 5)).toEqual({ kind: 'markFailed', reason: 'rate limited' });
  });

  it('fails permanent errors immediately', () => {
    expect(planDelivery(err({ kind: 'permanent', reason: 'unknown channel' }), 1, 5)).toEqual({
      kind: 'markFailed',
      reason: 'unknown channel',
    });
  });
});
