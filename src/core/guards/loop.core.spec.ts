import { describe, expect, it } from 'vitest';
import { toolFailure } from './tool-failure.core';
import {
  callIdsOf,
  decideLoop,
  exchangesAfter,
  isToolFailure,
  loopStopNotice,
  toolExchangesOf,
  type ToolExchange,
} from './loop.core';

const call = (callId: string, name: string, args: string) => ({ type: 'function_call', callId, name, arguments: args });
const result = (callId: string, output: unknown, status = 'completed') => ({
  type: 'function_call_result',
  callId,
  name: 'x',
  status,
  output,
});

const exchange = (output: string, failed = false, args = '{}'): ToolExchange => ({
  callId: 'c',
  name: 'memory_read',
  arguments: args,
  output,
  failed,
});

describe('toolExchangesOf', () => {
  it('pairs each call with its result and reads text outputs', () => {
    const items = [
      { role: 'user', content: 'oi' },
      call('c1', 'memory_read', '{"path":"a"}'),
      result('c1', { type: 'text', text: 'conteúdo' }),
      call('c2', 'send', '{"text":"x"}'),
      result('c2', 'ok'),
    ];
    expect(toolExchangesOf(items)).toEqual([
      { callId: 'c1', name: 'memory_read', arguments: '{"path":"a"}', output: 'conteúdo', failed: false },
      { callId: 'c2', name: 'send', arguments: '{"text":"x"}', output: 'ok', failed: false },
    ]);
  });

  it('skips results without a matching call', () => {
    expect(toolExchangesOf([result('orphan', 'ok')])).toEqual([]);
  });
});

describe('isToolFailure', () => {
  it('recognizes the SDK error and timeout outputs and incomplete results', () => {
    expect(isToolFailure('An error occurred while running the tool.', 'completed')).toBe(true);
    expect(isToolFailure("Tool 'memory_read' timed out after 3000ms.", 'completed')).toBe(true);
    expect(isToolFailure('qualquer coisa', 'incomplete')).toBe(true);
    expect(isToolFailure(toolFailure('notes/x.md não existe.'), 'completed')).toBe(true);
    expect(isToolFailure('Arquivo não encontrado.', 'completed')).toBe(false);
  });
});

describe('decideLoop', () => {
  it('is fine with varied calls', () => {
    expect(decideLoop([exchange('a'), exchange('b'), exchange('c')])).toEqual({ kind: 'ok' });
  });

  it('warns on the third identical call with the same result', () => {
    expect(decideLoop([exchange('a'), exchange('a')])).toEqual({ kind: 'ok' });
    expect(decideLoop([exchange('a'), exchange('a'), exchange('a')])).toEqual({ kind: 'warn', toolName: 'memory_read', repeats: 3 });
  });

  it('does not count the same call with a different result as a repeat', () => {
    expect(decideLoop([exchange('a'), exchange('b'), exchange('a'), exchange('b')])).toEqual({ kind: 'ok' });
  });

  it('stops on the fifth identical call with the same result', () => {
    expect(decideLoop(Array.from({ length: 5 }, () => exchange('a')))).toEqual({
      kind: 'stop',
      reason: 'repeatedCall',
      toolName: 'memory_read',
      repeats: 5,
    });
  });

  it('stops after eight tool errors in a row', () => {
    const errors = Array.from({ length: 8 }, (_, index) => exchange('falhou', true, `{"try":${String(index)}}`));
    expect(decideLoop(errors)).toEqual({ kind: 'stop', reason: 'toolErrors', errors: 8 });
    expect(decideLoop([...errors.slice(0, 7), exchange('ok'), errors[0] ?? exchange('falhou', true)])).toEqual({ kind: 'ok' });
  });
});

describe('loopStopNotice', () => {
  it('tells the person why the run stopped', () => {
    expect(loopStopNotice({ kind: 'stop', reason: 'toolErrors', errors: 8 })).toContain('8 chamadas de tool seguidas falharam');
  });
});

describe('exchangesAfter', () => {
  it('drops the exchanges whose call was already in the first model input', () => {
    const first = [call('old', 'memory_list', '{}'), result('old', 'vazio')];
    const later = [...first, call('new', 'memory_list', '{}'), result('new', 'vazio')];
    expect(exchangesAfter(later, callIdsOf(first)).map((entry) => entry.callId)).toEqual(['new']);
  });
});
