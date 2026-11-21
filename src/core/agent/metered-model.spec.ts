import { Usage, type ModelRequest } from '@openai/agents';
import { assistantMessage, ScriptedModel } from '@openai/agents/testing';
import { describe, expect, it } from 'vitest';
import { RunMeter } from '../usage/run-meter';
import { callUsageOf, MeteredModel } from './metered-model';

const price = { inputPerMillion: 0.1, cachedInputPerMillion: 0.01, outputPerMillion: 0.5 };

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
    const model = new MeteredModel(inner, meter);

    await model.getResponse(request);
    await model.getResponse(request);

    expect(meter.totals()).toEqual({ inputTokens: 1500, cachedInputTokens: 400, outputTokens: 120, modelCalls: 2 });
    expect(meter.costUsd()).toBeCloseTo((1100 * 0.1 + 400 * 0.01 + 120 * 0.5) / 1_000_000, 12);
  });

  it('refuses streamed responses, which it cannot meter', () => {
    const model = new MeteredModel(new ScriptedModel(), new RunMeter('gpt-6-luna', price));
    expect(() => model.getStreamedResponse()).toThrow(/not metered/);
  });
});
