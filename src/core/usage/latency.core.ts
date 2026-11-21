import { err, ok, type Result } from '../shared/result';

export type LatencyRow = Readonly<{ slug: string; runs: number; p50Ms: number | null; p95Ms: number | null }>;

export type LatencyRequest = Readonly<{ slug: string | null; days: number }>;

export const DEFAULT_LATENCY_DAYS = 7;

export const parseLatencyRequest = (argv: ReadonlyArray<string>): Result<LatencyRequest, string> => {
  let slug: string | null = null;
  let days = DEFAULT_LATENCY_DAYS;
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--agent=')) {
      slug = arg.slice('--agent='.length);
    } else if (arg.startsWith('--days=')) {
      days = Number(arg.slice('--days='.length));
      if (!Number.isInteger(days) || days <= 0) {
        return err(`--days precisa ser um inteiro positivo, recebi ${arg}`);
      }
    } else {
      return err(`Argumento desconhecido: ${arg}. Use --agent=<slug> e --days=<n>.`);
    }
  }
  return ok({ slug, days });
};

const seconds = (ms: number | null): string => (ms === null ? '-' : `${(ms / 1000).toFixed(1)} s`);

export const renderLatency = (rows: ReadonlyArray<LatencyRow>, days: number): string => {
  if (rows.length === 0) {
    return `Nenhuma run com resposta enviada nos últimos ${String(days)} dias.`;
  }
  const header = ['agente', 'runs', 'p50', 'p95'];
  const body = rows.map((row) => [row.slug, String(row.runs), seconds(row.p50Ms), seconds(row.p95Ms)]);
  const widths = header.map((title, index) => Math.max(title.length, ...body.map((line) => line[index]?.length ?? 0)));
  const format = (line: ReadonlyArray<string>): string =>
    line.map((cell, index) => cell.padEnd(widths[index] ?? 0)).join('  ').trimEnd();
  return [
    `Tempo até a primeira resposta, últimos ${String(days)} dias (do evento gravado até a 1ª mensagem enviada):`,
    format(header),
    ...body.map(format),
  ].join('\n');
};
