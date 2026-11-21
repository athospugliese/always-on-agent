import type {
  Model,
  ModelRequest,
  ModelResponse,
  ModelRetryAdvice,
  ModelRetryAdviceRequest,
  StreamEvent,
  Usage,
} from '@openai/agents';
import type { RunMeter } from '../usage/run-meter';
import type { ModelCallUsage } from '../usage/usage.core';

const CACHED_TOKENS_KEY = 'cached_tokens';

const cachedTokensIn = (details: Usage['inputTokensDetails'][number]): number => {
  const value = details[CACHED_TOKENS_KEY];
  return typeof value === 'number' ? value : 0;
};

export const callUsageOf = (usage: Usage): ModelCallUsage => ({
  inputTokens: usage.inputTokens,
  cachedInputTokens: usage.inputTokensDetails.reduce((total, details) => total + cachedTokensIn(details), 0),
  outputTokens: usage.outputTokens,
});

export class MeteredModel implements Model {
  constructor(
    private readonly inner: Model,
    private readonly meter: RunMeter,
  ) {}

  async getResponse(request: ModelRequest): Promise<ModelResponse> {
    const response = await this.inner.getResponse(request);
    this.meter.record(callUsageOf(response.usage));
    return response;
  }

  getStreamedResponse(): AsyncIterable<StreamEvent> {
    throw new Error('Streamed responses are not metered; runs must use getResponse.');
  }

  getRetryAdvice(args: ModelRetryAdviceRequest): Promise<ModelRetryAdvice | undefined> | ModelRetryAdvice | undefined {
    return this.inner.getRetryAdvice?.(args);
  }
}
