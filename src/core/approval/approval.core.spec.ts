import { describe, expect, it } from 'vitest';
import { approvalMessage, parseApprovalDecided, parseToolArguments, planResume } from './approval.core';
import { approvalIdOf } from '../shared/ids';

describe('planResume', () => {
  it('waits while any approval is pending', () => {
    expect(
      planResume([
        { id: approvalIdOf('a'), callId: 'c1', toolName: 't', arguments: {}, status: 'approved' },
        { id: approvalIdOf('b'), callId: 'c2', toolName: 't', arguments: {}, status: 'pending' },
      ]),
    ).toEqual({ kind: 'wait', pending: 1 });
  });

  it('resumes with a verdict per call, treating expired as rejected', () => {
    const plan = planResume([
      { id: approvalIdOf('a'), callId: 'c1', toolName: 't', arguments: {}, status: 'approved' },
      { id: approvalIdOf('b'), callId: 'c2', toolName: 't', arguments: {}, status: 'expired' },
    ]);
    expect(plan.kind === 'resume' && [...plan.verdicts]).toEqual([
      ['c1', 'approved'],
      ['c2', 'rejected'],
    ]);
  });
});

describe('approvalMessage', () => {
  it('describes a webhook post with the quoted content', () => {
    expect(approvalMessage({ callId: 'c', toolName: 'webhook_post', arguments: { webhook: 'anuncios', content: 'oi\ntudo' } })).toBe(
      '🔐 Pedido de aprovação\nPostar no webhook **anuncios**:\n> oi\n> tudo',
    );
  });

  it('falls back to JSON for unknown tools', () => {
    expect(approvalMessage({ callId: 'c', toolName: 'x', arguments: { a: 1 } })).toContain('"a": 1');
  });
});

describe('parseApprovalDecided', () => {
  it('validates the decision payload', () => {
    expect(parseApprovalDecided({ approvalId: 'a', verdict: 'approved', decidedBy: 'u', replyTo: null }).ok).toBe(true);
    expect(parseApprovalDecided({ approvalId: 'a', verdict: 'maybe', decidedBy: 'u', replyTo: null }).ok).toBe(false);
  });
});

describe('parseToolArguments', () => {
  it('parses JSON and keeps raw strings otherwise', () => {
    expect(parseToolArguments('{"a":1}')).toEqual({ a: 1 });
    expect(parseToolArguments('oops')).toBe('oops');
  });
});
