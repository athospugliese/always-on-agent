import { describe, expect, it } from 'vitest';
import { describeAgentToolsError, describeToolSelectionError, type ToolSelectionError } from './tools.errors';

describe('describeToolSelectionError', () => {
  it('lists the unknown tools', () => {
    const error: ToolSelectionError = { kind: 'unknownTools', toolNames: ['sned', 'digest_read'] };
    expect(describeToolSelectionError(error)).toBe('Tools que não existem no registry: sned, digest_read');
  });
});

describe('describeAgentToolsError', () => {
  it('describes unknown tools like the selection error', () => {
    expect(describeAgentToolsError({ kind: 'unknownTools', toolNames: ['sned'] })).toBe(
      'Tools que não existem no registry: sned',
    );
  });

  it('names the tool and the reason of an invalid config', () => {
    expect(
      describeAgentToolsError({ kind: 'invalidToolConfig', toolName: 'webhook_post', reason: 'webhooks: Invalid input' }),
    ).toBe('Configuração inválida para webhook_post: webhooks: Invalid input');
  });
});
