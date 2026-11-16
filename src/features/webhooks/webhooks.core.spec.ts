import { describe, expect, it } from 'vitest';
import { err } from '../../core/shared/result';
import { classifyWebhookStatus, parseWebhookConfig, planWebhookPost } from './webhooks.core';

const url = 'https://discord.com/api/webhooks/123/abc-DEF_1';

describe('parseWebhookConfig', () => {
  it('parses named Discord webhooks', () => {
    const result = parseWebhookConfig(` anuncios=${url} , log=${url}`);
    expect(result.ok && [...result.value.keys()]).toEqual(['anuncios', 'log']);
    expect(parseWebhookConfig(undefined)).toEqual({ ok: true, value: new Map() });
  });

  it('rejects non-Discord URLs without echoing them', () => {
    expect(parseWebhookConfig('x=https://evil.example/hook')).toEqual(err({ kind: 'invalidEntry', entry: 'x' }));
    expect(parseWebhookConfig(url)).toEqual(err({ kind: 'invalidEntry', entry: '(sem nome)' }));
  });
});

describe('planWebhookPost', () => {
  it('stages a webhook message addressed by name only', () => {
    expect(planWebhookPost('anuncios', ' oi ', ['anuncios'])).toEqual({
      ok: true,
      value: { channel: 'webhook', kind: 'message', body: { address: 'anuncios', text: 'oi' } },
    });
  });

  it('rejects unknown webhooks, empty and long content', () => {
    expect(planWebhookPost('x', 'oi', ['anuncios']).ok).toBe(false);
    expect(planWebhookPost('anuncios', ' ', ['anuncios'])).toEqual(err({ kind: 'emptyContent' }));
    expect(planWebhookPost('anuncios', 'a'.repeat(2001), ['anuncios']).ok).toBe(false);
  });
});

describe('classifyWebhookStatus', () => {
  it('retries rate limits and server errors only', () => {
    expect(classifyWebhookStatus(204)).toBe('ok');
    expect(classifyWebhookStatus(429)).toBe('transient');
    expect(classifyWebhookStatus(503)).toBe('transient');
    expect(classifyWebhookStatus(404)).toBe('permanent');
  });
});
