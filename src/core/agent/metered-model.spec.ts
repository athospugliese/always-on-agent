import { Usage, type ModelRequest } from '@openai/agents';
import { assistantMessage, ScriptedModel } from '@openai/agents/testing';
import { describe, expect, it } from 'vitest';
import { RunGuard } from '../guards/run-guard';
import { RunMeter } from '../usage/run-meter';
import { callUsageOf, MeteredModel } from './metered-model';

const price = { inputPerMillion: 0.1, cachedInputPerMillion: 0.01, outputPerMillion: 0.5 };
const roomyBudget = { perRunUsd: 100, monthlyUsd: 1000, autoReleases: 2 };
const guardFor = (meter: RunMeter, monthSpentBeforeUsd = 0): RunGuard =>
  new RunGuard({
    meter,
    budget: roomyBudget,
    monthSpentBeforeUsd,
    monthlyWaived: false,
    runLimits: { maxTurns: 10, maxDurationMs: 60_000 },
    startedAtMs: 0,
    clock: () => 0,
  });

const usage = (input: number, cached: number, output: number): Usage =>
  new Usage({
    requests: 1,
    inputTokens: input,
    outputTokens: output,
    totalTokens: input + output,
    inputTokensDetails: { cached_tokens: cached },
  });

const request: ModelRequest = {
  input: 'oi',
  modelSettings: {},
  tools: [],
  outputType: 'text',
  handoffs: [],
  tracing: false,
};

describe('callUsageOf', () => {
  it('reads the cached tokens from the input details', () => {
    expect(callUsageOf(usage(1000, 300, 50))).toEqual({ inputTokens: 1000, cachedInputTokens: 300, outputTokens: 50 });
  });
});

describe('MeteredModel', () => {
  it('records the usage of every response', async () => {
    const meter = new RunMeter('gpt-6-luna', price);
    const inner = new ScriptedModel([
      { usage: usage(1000, 400, 100), output: [assistantMessage('um')] },
      { usage: usage(500, 0, 20), output: [assistantMessage('dois')] },
    ]);
    const model = new MeteredModel(inner, meter, guardFor(meter));

    await model.getResponse(request);
    await model.getResponse(request);

    expect(meter.totals()).toEqual({ inputTokens: 1500, cachedInputTokens: 400, outputTokens: 120, modelCalls: 2 });
    expect(meter.costUsd()).toBeCloseTo((1100 * 0.1 + 400 * 0.01 + 120 * 0.5) / 1_000_000, 12);
  });

  it('answers with the pause note and skips the model once the guard stops the run', async () => {
    const meter = new RunMeter('gpt-6-luna', price);
    const inner = new ScriptedModel();
    const model = new MeteredModel(inner, meter, guardFor(meter, roomyBudget.monthlyUsd));

    const response = await model.getResponse(request);

    expect(inner.calls).toHaveLength(0);
    expect(meter.totals().modelCalls).toBe(0);
    expect(JSON.stringify(response.output)).toContain('Run pausada (');
  });

  it('adds the loop warning to the model input without touching the original request', async () => {
    const meter = new RunMeter('gpt-6-luna', price);
    const inner = new ScriptedModel([[assistantMessage('ok')]]);
    const model = new MeteredModel(inner, meter, guardFor(meter));
    const exchange = (index: number) => [
      { type: 'function_call' as const, callId: `c${String(index)}`, name: 'memory_list', arguments: '{}' },
      {
        type: 'function_call_result' as const,
        callId: `c${String(index)}`,
        name: 'memory_list',
        status: 'completed' as const,
        output: 'vazio',
      },
    ];
    await model.getResponse({ ...request, input: [{ role: 'user', content: 'oi' }] });
    const looping: ModelRequest = {
      ...request,
      input: [{ role: 'user', content: 'oi' }, ...exchange(1), ...exchange(2), ...exchange(3)],
    };
    inner.enqueue([assistantMessage('ok')]);

    await model.getResponse(looping);

    expect(JSON.stringify(inner.lastCall?.request.input)).toContain('Aviso do sistema');
    expect(JSON.stringify(looping.input)).not.toContain('Aviso do sistema');
  });

  it('sends tool outputs above 40 KB to the model cut, keeping the request it received intact', async () => {
    const meter = new RunMeter('gpt-6-luna', price);
    const inner = new ScriptedModel([[assistantMessage('ok')]]);
    const model = new MeteredModel(inner, meter, guardFor(meter));
    const big = 'x'.repeat(41 * 1024);
    const withBigResult: ModelRequest = {
      ...request,
      input: [
        { type: 'function_call', callId: 'c1', name: 'memory_read', arguments: '{}' },
        { type: 'function_call_result', callId: 'c1', name: 'memory_read', status: 'completed', output: big },
      ],
    };

    await model.getResponse(withBigResult);

    expect(JSON.stringify(inner.lastCall?.request.input)).toContain('Resultado cortado');
    expect(JSON.stringify(withBigResult.input)).not.toContain('Resultado cortado');
  });

  it('refuses streamed responses, which it cannot meter', () => {
    const meter = new RunMeter('gpt-6-luna', price);
    const model = new MeteredModel(new ScriptedModel(), meter, guardFor(meter));
    expect(() => model.getStreamedResponse()).toThrow(/not metered/);
  });
});
