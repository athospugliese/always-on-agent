import { err, ok, type Result } from '../../core/shared';

export const WEBHOOK_CHANNEL = 'webhook';
export const MAX_WEBHOOK_CONTENT = 2000;

export const WEBHOOK_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const DISCORD_WEBHOOK = /^https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;

export type WebhookConfig = ReadonlyMap<string, string>;

export type WebhookConfigError = Readonly<{ kind: 'invalidEntry'; entry: string }>;

export const parseWebhookConfig = (raw: string | undefined): Result<WebhookConfig, WebhookConfigError> => {
  const entries = (raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const parsed: Array<readonly [string, string]> = [];
  for (const entry of entries) {
    const separator = entry.indexOf('=');
    const name = entry.slice(0, separator).trim();
    const url = entry.slice(separator + 1).trim();
    if (separator <= 0 || !WEBHOOK_NAME.test(name) || !DISCORD_WEBHOOK.test(url)) {
      return err({ kind: 'invalidEntry', entry: separator > 0 ? name : '(sem nome)' });
    }
    parsed.push([name, url]);
  }
  return ok(new Map(parsed));
};

export type WebhookPostError =
  | Readonly<{ kind: 'unknownWebhook'; webhook: string; available: ReadonlyArray<string> }>
  | Readonly<{ kind: 'emptyContent' }>
  | Readonly<{ kind: 'tooLong'; length: number }>;

export type WebhookDraft = Readonly<{
  channel: string;
  kind: 'message';
  body: Readonly<{ address: string; text: string }>;
}>;

export const planWebhookPost = (
  webhook: string,
  content: string,
  available: ReadonlyArray<string>,
): Result<WebhookDraft, WebhookPostError> => {
  if (!available.includes(webhook)) {
    return err({ kind: 'unknownWebhook', webhook, available });
  }
  const text = content.trim();
  if (text.length === 0) {
    return err({ kind: 'emptyContent' });
  }
  if (text.length > MAX_WEBHOOK_CONTENT) {
    return err({ kind: 'tooLong', length: text.length });
  }
  return ok({ channel: WEBHOOK_CHANNEL, kind: 'message', body: { address: webhook, text } });
};

export const describeWebhookError = (error: WebhookPostError): string => {
  switch (error.kind) {
    case 'unknownWebhook':
      return error.available.length === 0
        ? 'Nenhum webhook liberado para este agente.'
        : `Webhook ${error.webhook} não existe. Disponíveis: ${error.available.join(', ')}.`;
    case 'emptyContent':
      return 'O conteúdo está vazio.';
    case 'tooLong':
      return `Conteúdo com ${String(error.length)} caracteres; o limite é ${String(MAX_WEBHOOK_CONTENT)}.`;
  }
};

export type WebhookResponseKind = 'ok' | 'transient' | 'permanent';

export const classifyWebhookStatus = (status: number): WebhookResponseKind =>
  status >= 200 && status < 300 ? 'ok' : status === 429 || status >= 500 ? 'transient' : 'permanent';
