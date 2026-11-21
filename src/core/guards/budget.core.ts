import { z } from 'zod';
import { MESSAGE_RECEIVED, type InboxEvent, type ReplyTarget } from '../inbox/inbox.types';
import type { OutboxDraft } from '../outbox/outbox.core';

export type BudgetLimits = Readonly<{
  perRunUsd: number;
  monthlyUsd: number;
  autoReleases: number;
}>;

export const MONTHLY_WARNING_RATIO = 0.8;

export type PauseReason = 'response' | 'monthly';

export const parsePauseReason = (raw: string | null): PauseReason | null =>
  raw === 'response' || raw === 'monthly' ? raw : null;

export type BudgetCheck = Readonly<{
  runSpentUsd: number;
  monthSpentBeforeUsd: number;
  releasesUsed: number;
  monthlyWaived: boolean;
}>;

export type BudgetDecision =
  | Readonly<{ kind: 'proceed' }>
  | Readonly<{ kind: 'autoRelease'; release: number; spentUsd: number }>
  | Readonly<{ kind: 'pause'; reason: PauseReason; spentUsd: number }>;

export const decideModelCall = (check: BudgetCheck, limits: BudgetLimits): BudgetDecision => {
  const monthSpent = check.monthSpentBeforeUsd + check.runSpentUsd;
  if (!check.monthlyWaived && monthSpent >= limits.monthlyUsd) {
    return { kind: 'pause', reason: 'monthly', spentUsd: monthSpent };
  }
  if (check.runSpentUsd < limits.perRunUsd * (check.releasesUsed + 1)) {
    return { kind: 'proceed' };
  }
  return check.releasesUsed < limits.autoReleases
    ? { kind: 'autoRelease', release: check.releasesUsed + 1, spentUsd: check.runSpentUsd }
    : { kind: 'pause', reason: 'response', spentUsd: check.runSpentUsd };
};

export const crossedMonthlyWarning = (monthSpentBeforeUsd: number, runCostUsd: number, limits: BudgetLimits): boolean => {
  const threshold = limits.monthlyUsd * MONTHLY_WARNING_RATIO;
  return monthSpentBeforeUsd < threshold && monthSpentBeforeUsd + runCostUsd >= threshold;
};

export const startOfUtcMonth = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

const CONTINUE_COMMAND = 'continue';

const wordsOf = (text: string): ReadonlyArray<string> =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 0);

const sameWords = (left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean =>
  left.length === right.length && left.every((word, index) => word === right[index]);

export const isContinueCommand = (text: string, agentNames: ReadonlyArray<string>): boolean => {
  const words = wordsOf(text);
  if (words.at(-1) !== CONTINUE_COMMAND) {
    return false;
  }
  const prefix = words.slice(0, -1);
  return prefix.length === 0 || agentNames.some((name) => sameWords(wordsOf(name), prefix));
};

const messageTextSchema = z.object({ text: z.string() });

export const hasContinueCommand = (events: ReadonlyArray<InboxEvent>, agentNames: ReadonlyArray<string>): boolean =>
  events.some((event) => {
    if (event.kind !== MESSAGE_RECEIVED) {
      return false;
    }
    const parsed = messageTextSchema.safeParse(event.payload);
    return parsed.success && isContinueCommand(parsed.data.text, agentNames);
  });

const CENT = 0.01;

export const formatUsd = (value: number): string =>
  `US$ ${value.toFixed(value > 0 && value < CENT ? 6 : 2).replace('.', ',')}`;

export const autoReleaseNotice = (release: number, spentUsd: number, limits: BudgetLimits): string =>
  `Esta resposta já custou ${formatUsd(spentUsd)}, acima do teto de ${formatUsd(limits.perRunUsd)} por resposta. Sigo sozinho (liberação ${String(release)} de ${String(limits.autoReleases)}).`;

export const pauseNotice = (reason: PauseReason, spentUsd: number, limits: BudgetLimits): string => {
  switch (reason) {
    case 'response':
      return `Pausei esta resposta: ela já custou ${formatUsd(spentUsd)}, depois de ${String(limits.autoReleases)} liberações automáticas do teto de ${formatUsd(limits.perRunUsd)}. Mande "continue" para eu seguir.`;
    case 'monthly':
      return `Pausei: o orçamento mensal deste agente acabou (${formatUsd(spentUsd)} de ${formatUsd(limits.monthlyUsd)}). Mande "continue" para liberar esta resposta.`;
  }
};

export const monthlyWarningNotice = (monthSpentUsd: number, limits: BudgetLimits): string =>
  `Aviso: este agente já usou ${String(Math.round(MONTHLY_WARNING_RATIO * 100))}% do orçamento mensal (${formatUsd(monthSpentUsd)} de ${formatUsd(limits.monthlyUsd)}).`;

export const pausedRunNote = (reason: PauseReason): string =>
  `[Run pausada pelo orçamento (${reason === 'response' ? 'teto por resposta' : 'orçamento mensal'}). Quando a pessoa mandar "continue", retome o trabalho de onde parou.]`;

export const runBudgetNotices = (
  run: Readonly<{
    releaseNotices: ReadonlyArray<string>;
    pause: Readonly<{ reason: PauseReason; spentUsd: number }> | null;
    monthSpentBeforeUsd: number;
    runCostUsd: number;
  }>,
  limits: BudgetLimits,
): ReadonlyArray<string> => [
  ...run.releaseNotices,
  ...(run.pause === null ? [] : [pauseNotice(run.pause.reason, run.pause.spentUsd, limits)]),
  ...(crossedMonthlyWarning(run.monthSpentBeforeUsd, run.runCostUsd, limits)
    ? [monthlyWarningNotice(run.monthSpentBeforeUsd + run.runCostUsd, limits)]
    : []),
];

export const budgetNoticeDrafts = (
  notices: ReadonlyArray<string>,
  replyTo: ReplyTarget | null,
): ReadonlyArray<OutboxDraft> =>
  replyTo === null
    ? []
    : notices.map((text) => ({ channel: replyTo.channel, kind: 'message' as const, body: { address: replyTo.address, text } }));

export const releaseFailedNotice =
  'Não consegui retomar depois do "continue": a run falhou. A conversa continua pausada; mande "continue" de novo.';
