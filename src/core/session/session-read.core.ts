import { z } from 'zod';

export const SESSION_READ_MAX_ITEMS = 20;
export const SESSION_READ_MAX_BYTES = 16 * 1024;

export type SessionReadItem = Readonly<{ seq: number; kind: 'item' | 'summary'; item: unknown }>;

export type SessionHit = Readonly<{ seq: number; createdAt: Date; snippet: string; sessionId?: string }>;

export type SessionReadRequest =
  | Readonly<{ kind: 'range'; fromSeq: number; toSeq: number }>
  | Readonly<{ kind: 'output'; callId: string; offset: number }>;

const messageSchema = z.object({ role: z.string(), content: z.unknown() });
const callSchema = z.object({ type: z.literal('function_call'), callId: z.string(), name: z.string(), arguments: z.string() });
const resultSchema = z.object({ type: z.literal('function_call_result'), callId: z.string(), output: z.unknown() });
const textSchema = z.object({ text: z.string() });

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const outputTextOf = (output: unknown): string => {
  if (typeof output === 'string') {
    return output;
  }
  const text = textSchema.safeParse(output);
  return text.success ? text.data.text : JSON.stringify(output);
};

const contentText = (content: unknown): string => {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map((part: unknown) => outputTextOf(part)).join('');
  }
  return outputTextOf(content);
};

export const planSessionRead = (
  input: Readonly<{ from_seq: number | null; to_seq: number | null; call_id: string | null; offset: number | null }>,
): SessionReadRequest | null => {
  if (input.call_id !== null) {
    return { kind: 'output', callId: input.call_id, offset: Math.max(0, input.offset ?? 0) };
  }
  if (input.from_seq === null) {
    return null;
  }
  const fromSeq = Math.max(1, input.from_seq);
  const toSeq = Math.max(fromSeq, Math.min(input.to_seq ?? fromSeq + SESSION_READ_MAX_ITEMS - 1, fromSeq + SESSION_READ_MAX_ITEMS - 1));
  return { kind: 'range', fromSeq, toSeq };
};

const renderItem = (row: SessionReadItem): string => {
  const prefix = `[${String(row.seq)}]${row.kind === 'summary' ? ' (resumo)' : ''}`;
  const message = messageSchema.safeParse(row.item);
  if (message.success) {
    return `${prefix} ${message.data.role}: ${contentText(message.data.content)}`;
  }
  const call = callSchema.safeParse(row.item);
  if (call.success) {
    return `${prefix} tool ${call.data.name} (call_id ${call.data.callId}): ${call.data.arguments}`;
  }
  const result = resultSchema.safeParse(row.item);
  if (result.success) {
    return `${prefix} resultado (call_id ${result.data.callId}): ${outputTextOf(result.data.output)}`;
  }
  return `${prefix} ${JSON.stringify(row.item)}`;
};

const capBytes = (text: string, limit: number): Readonly<{ text: string; cut: boolean }> => {
  const bytes = encoder.encode(text);
  return bytes.length <= limit
    ? { text, cut: false }
    : { text: decoder.decode(bytes.subarray(0, limit)).replace(/�+$/u, ''), cut: true };
};

export const renderSessionRange = (
  rows: ReadonlyArray<SessionReadItem>,
  request: Readonly<{ fromSeq: number; toSeq: number }>,
  limit: number = SESSION_READ_MAX_BYTES,
): string => {
  if (rows.length === 0) {
    return `Nenhum item entre ${String(request.fromSeq)} e ${String(request.toSeq)}.`;
  }
  const capped = capBytes(rows.map(renderItem).join('\n'), limit);
  const last = rows.at(-1)?.seq ?? request.toSeq;
  return capped.cut
    ? `${capped.text}\n\n[Trecho cortado em ${String(Math.floor(limit / 1024))} KB. Peça um intervalo menor ou continue de from_seq=${String(last)}.]`
    : capped.text;
};

export const renderOutputSlice = (
  callId: string,
  output: string | null,
  offset: number,
  limit: number = SESSION_READ_MAX_BYTES,
): string => {
  if (output === null) {
    return `Nenhum resultado com call_id ${callId} nesta sessão.`;
  }
  const bytes = encoder.encode(output);
  if (offset >= bytes.length) {
    return `O resultado de ${callId} tem ${String(bytes.length)} bytes; nada depois do deslocamento ${String(offset)}.`;
  }
  const slice = decoder.decode(bytes.subarray(offset, offset + limit)).replace(/�+$/u, '');
  const next = offset + encoder.encode(slice).length;
  return next >= bytes.length
    ? `${slice}\n\n[Fim do resultado de ${callId} (${String(bytes.length)} bytes).]`
    : `${slice}\n\n[Mostrados os bytes ${String(offset)} a ${String(next)} de ${String(bytes.length)}. Continue com call_id=${callId} e offset=${String(next)}.]`;
};

export const renderSessionHits = (hits: ReadonlyArray<SessionHit>): ReadonlyArray<string> =>
  hits.map(
    (hit) => `sessão${hit.sessionId === undefined ? '' : ` ${hit.sessionId}`} · item ${String(hit.seq)} · ${hit.createdAt.toISOString().slice(0, 10)} · ${hit.snippet.replace(/\s+/g, ' ').trim()}`,
  );
