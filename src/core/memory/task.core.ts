import { z } from 'zod';
import { splitFrontmatter } from '../shared/frontmatter.core';

export const TASK_PATH = /^tasks\/[a-z0-9][a-z0-9._-]*\.md$/;

export const isTaskPath = (path: string): boolean => TASK_PATH.test(path);

const PROGRESS_HEADING = /^##\s+progresso\s*$/i;
const ENTRY = /^\s*-\s+(.+)$/;

export type ActiveTask = Readonly<{ path: string; status: string | null; lastProgress: string | null }>;

const taskHeaderSchema = z.object({ status: z.string().min(1) });

const statusOf = (header: unknown): string | null => {
  const parsed = taskHeaderSchema.safeParse(header);
  return parsed.success ? parsed.data.status : null;
};

const lastProgressOf = (body: string): string | null => {
  const lines = body.split('\n');
  const start = lines.findIndex((line) => PROGRESS_HEADING.test(line.trim()));
  if (start === -1) {
    return null;
  }
  const section = lines.slice(start + 1);
  const end = section.findIndex((line) => /^#{1,2}\s/.test(line));
  const entries = (end === -1 ? section : section.slice(0, end)).flatMap((line) => {
    const match = ENTRY.exec(line);
    return match?.[1] === undefined ? [] : [match[1].trim()];
  });
  return entries.at(-1) ?? null;
};

export const parseActiveTask = (path: string, content: string): ActiveTask => {
  const split = splitFrontmatter(content);
  const header = split.ok ? split.value.header : null;
  const body = split.ok ? split.value.body : content;
  return { path, status: statusOf(header), lastProgress: lastProgressOf(body) };
};

export const activeTaskBlock = (tasks: ReadonlyArray<ActiveTask>, missing: ReadonlyArray<string>): string | null => {
  if (tasks.length === 0 && missing.length === 0) {
    return null;
  }
  const lines = [
    '### Tarefa ativa',
    'Este evento retoma uma tarefa. Confira o estado antes de agir e, ao avançar, acrescente uma linha em "## Progresso" do arquivo.',
    ...tasks.map(
      (task) =>
        `- ${task.path}: status ${task.status ?? '(sem status)'}; último progresso: ${task.lastProgress ?? '(nenhum)'}`,
    ),
    ...missing.map((path) => `- ${path}: o arquivo não existe mais; não invente o estado.`),
  ];
  return lines.join('\n');
};
