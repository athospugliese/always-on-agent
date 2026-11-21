import { z } from 'zod';
import { err, ok, type Result } from './core/shared/result';

const expectSchema = z.object({
  all: z.array(z.string()).default([]),
  any: z.array(z.string()).default([]),
  none: z.array(z.string()).default([]),
});

const caseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  setup: z.array(z.string().min(1)),
  probe: z.string().min(1),
  compact: z.boolean().default(false),
  marked: z.array(z.string()).default([]),
  expect: expectSchema,
});

const suiteSchema = z.object({ version: z.number().int(), cases: z.array(caseSchema).min(1) });

export type MemoryEvalCase = Readonly<z.infer<typeof caseSchema>>;
export type MemoryEvalSuite = Readonly<z.infer<typeof suiteSchema>>;
export type EvalMode = 'with' | 'without';

export const parseSuite = (raw: string): Result<MemoryEvalSuite, string> => {
  try {
    const parsed = suiteSchema.safeParse(JSON.parse(raw));
    return parsed.success ? ok(parsed.data) : err(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  } catch (error: unknown) {
    return err(error instanceof Error ? error.message : String(error));
  }
};

export const evalDatabaseUrl = (databaseUrl: string): Result<string, string> => {
  try {
    const url = new URL(databaseUrl);
    const name = url.pathname.replace(/^\//, '');
    url.pathname = `/${name.endsWith('_test') ? name : `${name}_test`}`;
    return /^\/[a-z0-9_]+_test$/.test(url.pathname) ? ok(url.href) : err(`banco inválido para o eval: ${url.pathname}`);
  } catch {
    return err('DATABASE_URL inválida');
  }
};

const WORD = '[\\p{L}\\p{N}_]';
const UNICODE_BOUNDARY = `(?:(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`;

const matches = (pattern: string, text: string): boolean =>
  new RegExp(pattern.replaceAll('\\b', UNICODE_BOUNDARY), 'iu').test(text);

export type Grade = Readonly<{ pass: boolean; failures: ReadonlyArray<string> }>;

export const gradeReply = (reply: string, expected: MemoryEvalCase['expect']): Grade => {
  const failures = [
    ...expected.all.filter((pattern) => !matches(pattern, reply)).map((pattern) => `faltou /${pattern}/`),
    ...(expected.any.length > 0 && !expected.any.some((pattern) => matches(pattern, reply))
      ? [`nenhum de ${expected.any.map((pattern) => `/${pattern}/`).join(', ')}`]
      : []),
    ...expected.none.filter((pattern) => matches(pattern, reply)).map((pattern) => `apareceu /${pattern}/`),
  ];
  return { pass: failures.length === 0, failures };
};

export type CaseResult = Readonly<{
  id: string;
  title: string;
  mode: EvalMode;
  reply: string;
  grade: Grade;
  readMemory: boolean;
  survivedSummary: boolean | null;
  costUsd: number;
}>;

const percent = (part: number, total: number): string => (total === 0 ? '-' : `${String(Math.round((part / total) * 100))}%`);

export type EvalSummary = Readonly<{
  passWith: number;
  passWithout: number;
  total: number;
  readRate: string;
  gain: string;
  survived: string;
}>;

export const summarize = (results: ReadonlyArray<CaseResult>): EvalSummary => {
  const withMemory = results.filter((result) => result.mode === 'with');
  const withoutMemory = results.filter((result) => result.mode === 'without');
  const passWith = withMemory.filter((result) => result.grade.pass).length;
  const passWithout = withoutMemory.filter((result) => result.grade.pass).length;
  const compacted = withMemory.filter((result) => result.survivedSummary !== null);
  const gainPoints = withMemory.length === 0 ? 0 : Math.round(((passWith - passWithout) / withMemory.length) * 100);
  return {
    passWith,
    passWithout,
    total: withMemory.length,
    readRate: percent(withMemory.filter((result) => result.readMemory).length, withMemory.length),
    gain: `${gainPoints >= 0 ? '+' : ''}${String(gainPoints)} pontos`,
    survived: percent(compacted.filter((result) => result.survivedSummary === true).length, compacted.length),
  };
};

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim().slice(0, 120);

export const renderReport = (
  results: ReadonlyArray<CaseResult>,
  meta: Readonly<{ model: string; suiteVersion: number; date: string }>,
): string => {
  const summary = summarize(results);
  const byId = new Map(results.filter((result) => result.mode === 'without').map((result) => [result.id, result]));
  const cost = results.reduce((total, result) => total + result.costUsd, 0);
  return [
    `# Eval de memória — ${meta.date}`,
    '',
    `Modelo: ${meta.model}. Casos: versão ${String(meta.suiteVersion)}, ${String(summary.total)} casos. Custo: US$ ${cost.toFixed(4)}.`,
    '',
    `- Nota com memória: ${String(summary.passWith)}/${String(summary.total)}`,
    `- Nota sem memória: ${String(summary.passWithout)}/${String(summary.total)}`,
    `- Ganho com memória: ${summary.gain}`,
    `- Taxa de leitura da memória (memory_read ou memory_search na resposta): ${summary.readRate}`,
    `- Fatos marcados que sobreviveram ao resumo: ${summary.survived}`,
    '',
    '| caso | com memória | sem memória | leu a memória | resumo | resposta com memória |',
    '|---|---|---|---|---|---|',
    ...results
      .filter((result) => result.mode === 'with')
      .map((result) => {
        const without = byId.get(result.id);
        const mark = (grade: Grade | undefined): string => (grade === undefined ? '-' : grade.pass ? '1' : `0 (${grade.failures.join('; ')})`);
        return `| ${result.id} | ${cell(mark(result.grade))} | ${cell(mark(without?.grade))} | ${result.readMemory ? 'sim' : 'não'} | ${
          result.survivedSummary === null ? '-' : result.survivedSummary ? 'sobreviveu' : 'perdeu'
        } | ${cell(result.reply)} |`;
      }),
    '',
  ].join('\n');
};
