import {
  Usage,
  type AgentInputItem,
  type AgentOutputItem,
  type Model,
  type ModelRequest,
  type ModelResponse,
  type ModelRetryAdvice,
  type ModelRetryAdviceRequest,
  type StreamEvent,
} from '@openai/agents';
import type { RunGuard } from '../guards/run-guard';
import { truncateToolOutputs } from '../guards/tool-output.core';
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

const stoppedResponse = (note: string): ModelResponse => {
  const message: AgentOutputItem = {
    type: 'message',
    role: 'assistant',
    status: 'completed',
    content: [{ type: 'output_text', text: note }],
  };
  return { usage: new Usage(), output: [message] };
};

const prepareRequest = (request: ModelRequest, warning: string | null): ModelRequest => {
  if (typeof request.input === 'string') {
    return warning === null
      ? request
      : { ...request, input: [{ role: 'user', content: request.input }, { role: 'user', content: warning }] };
  }
  const items: AgentInputItem[] = [...truncateToolOutputs(request.input)];
  return { ...request, input: warning === null ? items : [...items, { role: 'user', content: warning }] };
};

const countChanged = (before: ModelRequest['input'], after: ModelRequest['input']): number =>
  typeof before === 'string' || typeof after === 'string'
    ? 0
    : before.filter((item, index) => after[index] !== item).length;

export class MeteredModel implements Model {
  constructor(
    private readonly inner: Model,
    private readonly meter: RunMeter,
    private readonly guard: RunGuard,
  ) {}

  async getResponse(request: ModelRequest): Promise<ModelResponse> {
    const items = typeof request.input === 'string' ? [] : request.input;
    const verdict = this.guard.beforeCall(items);
    if (verdict.kind === 'stop') {
      return stoppedResponse(verdict.note);
    }
    const prepared = prepareRequest(request, verdict.warning);
    this.guard.recordTruncations(countChanged(request.input, prepared.input));
    const response = await this.inner.getResponse(prepared);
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
