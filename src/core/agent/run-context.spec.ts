import { describe, expect, it } from 'vitest';
import { fakeToolRunContext } from '../../testing/run-tool';
import { runtimeOf, toRunContext } from './run-context';

describe('runtimeOf', () => {
  it('finds the run context inside the serializable context of the SDK', () => {
    const context = fakeToolRunContext();
    expect(runtimeOf({ context: toRunContext(context) })).toBe(context);
  });

  it('accepts no other shape', () => {
    const context = fakeToolRunContext();
    expect(runtimeOf({ context })).toBeUndefined();
    expect(runtimeOf({ context: { runtime: { scope: context.scope } } })).toBeUndefined();
    expect(runtimeOf({ context: undefined })).toBeUndefined();
    expect(runtimeOf(undefined)).toBeUndefined();
  });
});

describe('AgentRunContext', () => {
  it('answers the config trecho of a tool by name, and undefined for a tool without one', () => {
    const context = fakeToolRunContext({ scope: { toolConfig: { webhook_post: { webhooks: ['releases'] } } } });
    expect(context.toolConfigOf('webhook_post')).toEqual({ webhooks: ['releases'] });
    expect(context.toolConfigOf('send')).toBeUndefined();
    expect(context.toolConfigOf('constructor')).toBeUndefined();
  });

  it('keeps the call ids of the outputs that were cut', () => {
    const context = fakeToolRunContext();
    expect(context.cutOutputs()).toEqual([]);
    context.noteOutputCut('call-1');
    context.noteOutputCut('call-2');
    expect(context.cutOutputs()).toEqual(['call-1', 'call-2']);
  });
});
