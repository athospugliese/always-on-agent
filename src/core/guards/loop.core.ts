import { z } from 'zod';
import { isMarkedToolFailure } from './tool-failure.core';

export type LoopLimits = Readonly<{
  repeatWarnAt: number;
  repeatStopAt: number;
  consecutiveErrorStopAt: number;
}>;

export const LOOP_LIMITS: LoopLimits = { repeatWarnAt: 3, repeatStopAt: 5, consecutiveErrorStopAt: 8 };

export type ToolExchange = Readonly<{ callId: string; name: string; arguments: string; output: string; failed: boolean }>;

const functionCallSchema = z.object({
  type: z.literal('function_call'),
  callId: z.string(),
  name: z.string(),
  arguments: z.string(),
});

const functionResultSchema = z.object({
  type: z.literal('function_call_result'),
  callId: z.string(),
  status: z.string().optional(),
  output: z.unknown(),
});

const SDK_TOOL_ERROR = 'An error occurred while running the tool.';
const SDK_TOOL_TIMEOUT = /^Tool '.+' timed out after \d+ms\.$/;

const outputText = (output: unknown): string => {
  if (typeof output === 'string') {
    return output;
  }
  const text = z.object({ type: z.literal('text'), text: z.string() }).safeParse(output);
  return text.success ? text.data.text : JSON.stringify(output);
};

export const isToolFailure = (output: string, status: string | undefined): boolean =>
  status === 'incomplete' ||
  isMarkedToolFailure(output) ||
  output.trim() === SDK_TOOL_ERROR ||
  SDK_TOOL_TIMEOUT.test(output.trim());

export const toolExchangesOf = (items: ReadonlyArray<unknown>): ReadonlyArray<ToolExchange> => {
  const calls = new Map<string, z.infer<typeof functionCallSchema>>();
  const exchanges: ToolExchange[] = [];
  for (const item of items) {
    const call = functionCallSchema.safeParse(item);
    if (call.success) {
      calls.set(call.data.callId, call.data);
      continue;
    }
    const result = functionResultSchema.safeParse(item);
    if (!result.success) {
      continue;
    }
    const matching = calls.get(result.data.callId);
    if (matching === undefined) {
      continue;
    }
    const output = outputText(result.data.output);
    exchanges.push({
      callId: matching.callId,
      name: matching.name,
      arguments: matching.arguments,
      output,
      failed: isToolFailure(output, result.data.status),
    });
  }
  return exchanges;
};

export const callIdsOf = (items: ReadonlyArray<unknown>): ReadonlySet<string> =>
  new Set(
    items.flatMap((item) => {
      const call = functionCallSchema.safeParse(item);
      return call.success ? [call.data.callId] : [];
    }),
  );

export const exchangesAfter = (
  items: ReadonlyArray<unknown>,
  earlierCallIds: ReadonlySet<string>,
): ReadonlyArray<ToolExchange> => toolExchangesOf(items).filter((exchange) => !earlierCallIds.has(exchange.callId));

export type LoopDecision =
  | Readonly<{ kind: 'ok' }>
  | Readonly<{ kind: 'warn'; toolName: string; repeats: number }>
  | Readonly<{ kind: 'stop'; reason: 'repeatedCall'; toolName: string; repeats: number }>
  | Readonly<{ kind: 'stop'; reason: 'toolErrors'; errors: number }>;

const trailingFailures = (exchanges: ReadonlyArray<ToolExchange>): number => {
  const lastSuccess = exchanges.findLastIndex((exchange) => !exchange.failed);
  return exchanges.length - 1 - lastSuccess;
};

const mostRepeated = (exchanges: ReadonlyArray<ToolExchange>): Readonly<{ toolName: string; repeats: number }> | null => {
  const counts = new Map<string, Readonly<{ toolName: string; repeats: number }>>();
  for (const exchange of exchanges) {
    const key = JSON.stringify([exchange.name, exchange.arguments, exchange.output]);
    counts.set(key, { toolName: exchange.name, repeats: (counts.get(key)?.repeats ?? 0) + 1 });
  }
  return [...counts.values()].reduce<Readonly<{ toolName: string; repeats: number }> | null>(
    (best, entry) => (best === null || entry.repeats > best.repeats ? entry : best),
    null,
  );
};

export const decideLoop = (exchanges: ReadonlyArray<ToolExchange>, limits: LoopLimits = LOOP_LIMITS): LoopDecision => {
  const errors = trailingFailures(exchanges);
  if (errors >= limits.consecutiveErrorStopAt) {
    return { kind: 'stop', reason: 'toolErrors', errors };
  }
  const repeated = mostRepeated(exchanges);
  if (repeated === null || repeated.repeats < limits.repeatWarnAt) {
    return { kind: 'ok' };
  }
  return repeated.repeats >= limits.repeatStopAt
    ? { kind: 'stop', reason: 'repeatedCall', toolName: repeated.toolName, repeats: repeated.repeats }
    : { kind: 'warn', toolName: repeated.toolName, repeats: repeated.repeats };
};

export const loopWarning = (toolName: string, repeats: number, limits: LoopLimits = LOOP_LIMITS): string =>
  `Aviso do sistema: você já chamou \`${toolName}\` ${String(repeats)} vezes com os mesmos argumentos e recebeu o mesmo resultado. Mude de abordagem ou encerre; na ${String(limits.repeatStopAt)}ª repetição a run é parada.`;

export type LoopStop = Extract<LoopDecision, { kind: 'stop' }>;

export const describeLoopStop = (stop: LoopStop): string => {
  switch (stop.reason) {
    case 'repeatedCall':
      return `a mesma chamada de \`${stop.toolName}\` se repetiu ${String(stop.repeats)} vezes com o mesmo resultado`;
    case 'toolErrors':
      return `${String(stop.errors)} chamadas de tool seguidas falharam`;
  }
};

export const stoppedRunNote = (stop: LoopStop): string =>
  `[Run parada pela trava anti-loop: ${describeLoopStop(stop)}. Na próxima mensagem da pessoa, explique o que tentou e peça orientação antes de repetir.]`;

export const loopStopNotice = (stop: LoopStop): string =>
  `Parei esta resposta: ${describeLoopStop(stop)}. Me diga como seguir.`;
