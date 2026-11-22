import { z } from 'zod';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const MAX_TOOL_OUTPUT_BYTES = 40 * 1024;
export const TOOL_OUTPUT_HARD_MAX_BYTES = 1024 * 1024;

export const exceedsBytes = (text: string, limit: number): boolean => encoder.encode(text).length > limit;

const resultSchema = z.object({ type: z.literal('function_call_result'), callId: z.string().optional(), output: z.unknown() });
const textOutputSchema = z.object({ type: z.literal('text'), text: z.string() });


const kilobytes = (bytes: number): string => String(Math.ceil(bytes / 1024));

export const truncationNotice = (bytes: number, limit: number): string =>
  `[Resultado cortado: a tool devolveu ${kilobytes(bytes)} KB, acima do limite de ${kilobytes(limit)} KB. Refaça a chamada com um filtro ou intervalo mais estreito.]`;

export const truncateText = (text: string, limit: number = MAX_TOOL_OUTPUT_BYTES): string => {
  const bytes = encoder.encode(text);
  if (bytes.length <= limit) {
    return text;
  }
  const notice = `\n\n${truncationNotice(bytes.length, limit)}`;
  const room = Math.max(0, limit - encoder.encode(notice).length);
  const kept = decoder.decode(bytes.subarray(0, room)).replace(/�+$/u, '');
  return `${kept}${notice}`;
};

const truncateOutput = (output: unknown, limit: number): unknown => {
  if (typeof output === 'string') {
    return truncateText(output, limit);
  }
  const text = textOutputSchema.safeParse(output);
  if (!text.success) {
    return output;
  }
  const cut = truncateText(text.data.text, limit);
  return cut === text.data.text ? output : { ...text.data, text: cut };
};

export const truncateToolOutputs = <Item>(
  items: ReadonlyArray<Item>,
  limit: number = MAX_TOOL_OUTPUT_BYTES,
): ReadonlyArray<Item> =>
  items.map((item) => {
    const result = resultSchema.safeParse(item);
    if (!result.success) {
      return item;
    }
    const output = truncateOutput(result.data.output, limit);
    return output === result.data.output ? item : { ...item, output };
  });

export const truncatedCallIds = <Item>(before: ReadonlyArray<Item>, after: ReadonlyArray<Item>): ReadonlyArray<string> =>
  before.flatMap((item, index) => {
    if (after[index] === item) {
      return [];
    }
    const result = resultSchema.safeParse(item);
    return result.success && result.data.callId !== undefined ? [result.data.callId] : [];
  });
