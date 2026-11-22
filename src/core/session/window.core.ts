import { z } from 'zod';

export type StoredSessionItem<Item> = Readonly<{
  seq: number;
  kind: 'item' | 'summary';
  coversThroughSeq: number | null;
  item: Item;
}>;

export type WindowLimits = Readonly<{ staleToolResultTurns: number; toolOutputBytes: number }>;

const callSchema = z.object({ type: z.literal('function_call'), callId: z.string() });
const resultSchema = z.object({ type: z.literal('function_call_result'), callId: z.string(), output: z.unknown() });
const textOutputSchema = z.object({ type: z.literal('text'), text: z.string() });
const assistantSchema = z.object({ role: z.literal('assistant') });

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const byteLength = (text: string): number => encoder.encode(text).length;

const callIdOf = (item: unknown): string | null => {
  const call = callSchema.safeParse(item);
  return call.success ? call.data.callId : null;
};

const resultCallIdOf = (item: unknown): string | null => {
  const result = resultSchema.safeParse(item);
  return result.success ? result.data.callId : null;
};

const isModelOutput = (item: unknown): boolean =>
  callSchema.safeParse(item).success || assistantSchema.safeParse(item).success;

export const staleResultNotice = (callId: string): string =>
  `[Resultado antigo omitido da janela (call_id ${callId}). Releia com session_read se precisar.]`;

export const windowCutNotice = (callId: string, shownBytes: number, totalBytes: number): string =>
  `[Resultado cortado na janela: ${String(shownBytes)} de ${String(totalBytes)} bytes (call_id ${callId}). Para ler o resto, use session_read com call_id=${callId} e offset=${String(shownBytes)}.]`;

export const sliceFromSummary = <Item>(rows: ReadonlyArray<StoredSessionItem<Item>>): ReadonlyArray<Item> => {
  const summaryIndex = rows.findLastIndex((row) => row.kind === 'summary');
  const summary = summaryIndex === -1 ? undefined : rows[summaryIndex];
  const coveredThrough = summary?.coversThroughSeq ?? 0;
  const recent = rows.filter((row) => row.kind === 'item' && row.seq > coveredThrough).map((row) => row.item);
  const window = summary === undefined ? recent : [summary.item, ...recent];
  const calls = new Set(window.map(callIdOf).filter((id): id is string => id !== null));
  const results = new Set(window.map(resultCallIdOf).filter((id): id is string => id !== null));
  return window.filter((item) => {
    const call = callIdOf(item);
    if (call !== null) {
      return results.has(call);
    }
    const result = resultCallIdOf(item);
    return result === null || calls.has(result);
  });
};

const turnsOf = (items: ReadonlyArray<unknown>): ReadonlyArray<number> => {
  let turn = 0;
  let previousWasOutput = false;
  return items.map((item) => {
    const output = isModelOutput(item);
    if (output && !previousWasOutput) {
      turn += 1;
    }
    previousWasOutput = output;
    return turn;
  });
};

const textOf = (output: unknown): string | null => {
  if (typeof output === 'string') {
    return output;
  }
  const text = textOutputSchema.safeParse(output);
  return text.success ? text.data.text : null;
};

const withText = (output: unknown, text: string): unknown => (typeof output === 'string' ? text : { type: 'text', text });

const cutText = (text: string, callId: string, limit: number): string => {
  const total = byteLength(text);
  if (total <= limit) {
    return text;
  }
  const room = Math.max(0, limit - byteLength(windowCutNotice(callId, limit, total)) - 2);
  const kept = decoder.decode(encoder.encode(text).subarray(0, room)).replace(/�+$/u, '');
  return `${kept}\n\n${windowCutNotice(callId, byteLength(kept), total)}`;
};

export const shapeWindow = <Item>(
  items: ReadonlyArray<Item>,
  limits: WindowLimits,
  historyLength: number = items.length,
): ReadonlyArray<Item> => {
  const turns = turnsOf(items);
  const currentTurn = (turns.at(-1) ?? 0) + 1;
  return items.map((item, index) => {
    const result = resultSchema.safeParse(item);
    if (!result.success) {
      return item;
    }
    const text = textOf(result.data.output);
    if (text === null) {
      return item;
    }
    const age = currentTurn - (turns[index] ?? 0);
    const shaped =
      index < historyLength && age > limits.staleToolResultTurns
        ? staleResultNotice(result.data.callId)
        : cutText(text, result.data.callId, limits.toolOutputBytes);
    return shaped === text ? item : { ...item, output: withText(result.data.output, shaped) };
  });
};

export const estimateTokens = (items: ReadonlyArray<unknown>): number =>
  Math.ceil(items.reduce<number>((total, item) => total + JSON.stringify(item).length, 0) / 4);
