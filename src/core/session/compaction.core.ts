import { z } from 'zod';
import type { EventDescribeError } from '../inbox/inbox.errors';
import type { EventInput } from '../inbox/inbox.types';
import { ok, type Result } from '../shared/result';
import { estimateTokens, sliceFromSummary, type StoredSessionItem } from './window.core';

export const SESSION_COMPACT = 'session.compact';
export const COMPACTION_SOURCE = 'system';
export const FACTS_PATH = 'notes/fatos.md';
export const FACTS_INDEX_LINE = `- ${FACTS_PATH}: fatos e decisões salvos pela compactação da sessão, com evidência.`;

export const describeCompaction = (): Result<EventInput, EventDescribeError> =>
  ok({ text: 'Compactação da sessão.', replyTo: null });

export type CompactionLimits = Readonly<{ tokens: number; recentItems: number }>;

export type CompactionPlan<Item> = Readonly<{
  previousSummary: Item | null;
  items: ReadonlyArray<StoredSessionItem<Item>>;
  firstSeq: number;
  coversThroughSeq: number;
}>;

const resultSchema = z.object({ type: z.literal('function_call_result') });
const callSchema = z.object({ type: z.literal('function_call'), name: z.string(), arguments: z.string() });
const resultOutputSchema = z.object({ type: z.literal('function_call_result'), output: z.unknown() });
const messageSchema = z.object({ role: z.enum(['user', 'assistant', 'system']), content: z.unknown() });
const textPartSchema = z.object({ text: z.string() });

export const compactionSourceId = (sessionId: string, lastSeq: number): string => `compact:${sessionId}:${String(lastSeq)}`;

export const needsCompaction = <Item>(rows: ReadonlyArray<StoredSessionItem<Item>>, limits: CompactionLimits): boolean =>
  estimateTokens(sliceFromSummary(rows)) > limits.tokens;

export const planCompaction = <Item>(
  rows: ReadonlyArray<StoredSessionItem<Item>>,
  limits: CompactionLimits,
): CompactionPlan<Item> | null => {
  const summary = rows.findLast((row) => row.kind === 'summary');
  const coveredThrough = summary?.coversThroughSeq ?? 0;
  const open = rows.filter((row) => row.kind === 'item' && row.seq > coveredThrough);
  let boundary = open.length - limits.recentItems - 1;
  while (boundary >= 0 && resultSchema.safeParse(open[boundary + 1]?.item).success) {
    boundary -= 1;
  }
  const last = open[boundary];
  const first = open[0];
  if (boundary < 0 || last === undefined || first === undefined) {
    return null;
  }
  return {
    previousSummary: summary?.item ?? null,
    items: open.slice(0, boundary + 1),
    firstSeq: first.seq,
    coversThroughSeq: last.seq,
  };
};

const MAX_RENDERED_OUTPUT = 2_000;

const clip = (text: string): string =>
  text.length <= MAX_RENDERED_OUTPUT ? text : `${text.slice(0, MAX_RENDERED_OUTPUT)}… (${String(text.length)} caracteres)`;

const textOf = (content: unknown): string => {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part: unknown) => {
        const parsed = textPartSchema.safeParse(part);
        return parsed.success ? parsed.data.text : '';
      })
      .join('');
  }
  const single = textPartSchema.safeParse(content);
  return single.success ? single.data.text : JSON.stringify(content);
};

const renderItem = (seq: number, item: unknown): string | null => {
  const message = messageSchema.safeParse(item);
  if (message.success) {
    return `[${String(seq)}] ${message.data.role}: ${clip(textOf(message.data.content))}`;
  }
  const call = callSchema.safeParse(item);
  if (call.success) {
    return `[${String(seq)}] tool ${call.data.name}(${clip(call.data.arguments)})`;
  }
  const result = resultOutputSchema.safeParse(item);
  if (result.success) {
    return `[${String(seq)}] resultado: ${clip(textOf(result.data.output))}`;
  }
  return null;
};

const previousText = (item: unknown): string | null => {
  if (item === null) {
    return null;
  }
  const message = messageSchema.safeParse(item);
  return message.success ? textOf(message.data.content) : null;
};

export const renderTranscript = <Item>(plan: CompactionPlan<Item>): string =>
  [
    ...(previousText(plan.previousSummary) === null ? [] : [`Resumo anterior:\n${previousText(plan.previousSummary) ?? ''}`]),
    'Itens da sessão a resumir:',
    ...plan.items.flatMap((row) => {
      const rendered = renderItem(row.seq, row.item);
      return rendered === null ? [] : [rendered];
    }),
  ].join('\n');

export const COMPACTION_INSTRUCTIONS = [
  'Você resume a sessão de um agente always-on para que ele continue o trabalho sem reler os itens antigos.',
  'Primeiro cobertura, depois precisão: não perca nenhuma decisão, pendência, tarefa aberta, preferência dita pela pessoa ou fato marcado como importante.',
  'Copie literalmente os valores que a pessoa marcou como importantes ou pediu para guardar (números, ramais, datas, prazos, nomes): nunca os resuma nem os omita.',
  'Descarte o que se repete: saídas de tool iguais, cumprimentos, confirmações sem conteúdo, textos de enchimento.',
  'Escreva em português, em tópicos curtos, com as seções: Decisões, Pendências e tarefas abertas, Preferências e fatos, Contexto.',
  'Cite os números dos itens entre colchetes ao lado de cada tópico, como [12].',
  'Em facts, liste só os fatos que valem além desta conversa (preferências, regras, decisões duradouras), cada um com os números dos itens que o comprovam. confirmed = true só se a própria pessoa disse ou confirmou.',
  'Se houver um resumo anterior, incorpore o que ele diz: o novo resumo substitui o anterior.',
].join('\n');

export const compactionOutputSchema = z.object({
  summary: z.string().min(1),
  facts: z.array(
    z.object({
      rule: z.string().min(1),
      evidence: z.array(z.number().int()),
      confirmed: z.boolean(),
    }),
  ),
});

export type CompactionOutput = Readonly<z.infer<typeof compactionOutputSchema>>;

export const summaryText = (summary: string, firstSeq: number, coversThroughSeq: number): string =>
  [
    `Resumo da sessão até aqui (itens ${String(firstSeq)} a ${String(coversThroughSeq)}; os itens continuam gravados e podem ser relidos com session_read).`,
    summary.trim(),
    `Origem: itens ${String(firstSeq)}–${String(coversThroughSeq)}`,
  ].join('\n\n');

export const factLine = (fact: CompactionOutput['facts'][number]): string =>
  `- ${fact.rule.trim()} Evidência: itens ${fact.evidence.length === 0 ? '(nenhum)' : fact.evidence.join(', ')}. Status: ${fact.confirmed ? 'confirmado' : 'não confirmado'}.`;

export const mergeFacts = (existing: string | null, facts: CompactionOutput['facts']): string | null => {
  const current = existing?.trim() ?? '';
  const known = new Set(current.split('\n').map((line) => line.trim()));
  const added = facts.map(factLine).filter((line) => !known.has(line));
  if (added.length === 0) {
    return null;
  }
  const header = current === '' ? '# Fatos salvos pela compactação' : current;
  return [header, ...added].join('\n');
};

export const withIndexLine = (index: string | null, line: string): string | null => {
  const current = index?.trim() ?? '';
  const path = line.split(':')[0] ?? line;
  if (current.split('\n').some((existing) => existing.startsWith(path))) {
    return null;
  }
  return current === '' ? line : `${current}\n${line}`;
};
