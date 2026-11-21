import type { AgentCard } from '../agents/agents.core';
import { z } from 'zod';
import { MESSAGE_RECEIVED, type InboxEvent, type NewEvent } from '../inbox/inbox.types';

export const CONTROL_INTENTS = [
  'none',
  'stop',
  'continue',
  'pause_all',
  'resume_all',
  'pause_agent',
  'resume_agent',
  'read_only_on',
  'read_only_off',
] as const;

export type ControlIntent = (typeof CONTROL_INTENTS)[number];

export const CONTROL_CONFIDENCE = 0.8;

export const CONTROL_SOURCE = 'control';

export const controlClassificationSchema = z.object({
  intent: z.enum(CONTROL_INTENTS),
  target: z.string().nullable(),
  confidence: z.number().min(0).max(1),
});

export type ControlClassification = Readonly<z.infer<typeof controlClassificationSchema>>;

export type AgentName = Pick<AgentCard, 'slug' | 'displayName'>;

export const needsControlClassification = (event: Pick<NewEvent, 'kind' | 'scope'>): boolean =>
  event.kind === MESSAGE_RECEIVED && event.scope.personId !== null;

const messageTextSchema = z.object({ text: z.string() });

export const messageTextOf = (event: Pick<InboxEvent, 'payload'>): string => {
  const parsed = messageTextSchema.safeParse(event.payload);
  return parsed.success ? parsed.data.text : '';
};

const wordsOf = (text: string): ReadonlyArray<string> =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 0);

const phrase = (words: ReadonlyArray<string>, expected: string): boolean => words.join(' ') === expected;

const agentPrefix = (words: ReadonlyArray<string>, agents: ReadonlyArray<AgentName>): Readonly<{ slug: string; rest: ReadonlyArray<string> }> | null => {
  for (const agent of agents) {
    for (const name of [agent.slug, agent.displayName]) {
      const nameWords = wordsOf(name);
      if (nameWords.length > 0 && nameWords.every((word, index) => words[index] === word)) {
        return { slug: agent.slug, rest: words.slice(nameWords.length) };
      }
    }
  }
  return null;
};

const STOP = ['pare', 'parar', 'stop', 'cancele', 'cancelar', 'pare agora'];
const CONTINUE = ['continue', 'continuar', 'pode continuar', 'siga'];
const PAUSE = ['pausar', 'pause', 'pausa'];
const RESUME = ['retomar', 'retome', 'despausar'];
const READ_ONLY_ON = ['modo leitura', 'modo so leitura', 'somente leitura', 'so leitura'];
const READ_ONLY_OFF = ['modo escrita', 'sair do modo leitura', 'liberar escrita'];

const matchAny = (words: ReadonlyArray<string>, phrases: ReadonlyArray<string>): boolean =>
  phrases.some((candidate) => phrase(words, candidate));

const rule = (intent: ControlIntent, target: string | null): ControlClassification => ({ intent, target, confidence: 1 });

export const classifyByRules = (text: string, agents: ReadonlyArray<AgentName>): ControlClassification | null => {
  const words = wordsOf(text);
  if (words.length === 0) {
    return null;
  }
  if (matchAny(words, PAUSE.map((word) => `${word} tudo`))) {
    return rule('pause_all', null);
  }
  if (matchAny(words, RESUME.map((word) => `${word} tudo`))) {
    return rule('resume_all', null);
  }
  const prefixed = agentPrefix(words, agents);
  const target = prefixed?.slug ?? null;
  const rest = prefixed?.rest ?? words;
  if (matchAny(rest, STOP)) {
    return rule('stop', target);
  }
  if (matchAny(rest, CONTINUE)) {
    return rule('continue', target);
  }
  if (matchAny(rest, READ_ONLY_ON)) {
    return rule('read_only_on', target);
  }
  if (matchAny(rest, READ_ONLY_OFF)) {
    return rule('read_only_off', target);
  }
  if (target !== null && matchAny(rest, PAUSE)) {
    return rule('pause_agent', target);
  }
  if (target !== null && matchAny(rest, RESUME)) {
    return rule('resume_agent', target);
  }
  const suffixed = rest.length === 2 ? agentPrefix(rest.slice(1), agents) : null;
  if (suffixed !== null && suffixed.rest.length === 0 && matchAny(rest.slice(0, 1), PAUSE)) {
    return rule('pause_agent', suffixed.slug);
  }
  if (suffixed !== null && suffixed.rest.length === 0 && matchAny(rest.slice(0, 1), RESUME)) {
    return rule('resume_agent', suffixed.slug);
  }
  return null;
};

const MODEL_DECIDABLE: ReadonlySet<ControlIntent> = new Set<ControlIntent>([
  'stop',
  'continue',
  'pause_all',
  'pause_agent',
  'read_only_on',
]);

export const decideControl = (
  byRules: ControlClassification | null,
  byModel: ControlClassification | null,
  threshold: number = CONTROL_CONFIDENCE,
): Readonly<{ intent: ControlIntent; target: string | null }> => {
  if (byRules !== null) {
    return { intent: byRules.intent, target: byRules.target };
  }
  if (byModel === null || !MODEL_DECIDABLE.has(byModel.intent) || byModel.confidence < threshold) {
    return { intent: 'none', target: null };
  }
  return { intent: byModel.intent, target: byModel.target };
};

export const CONTROL_CLASSIFIER_INSTRUCTIONS = [
  'Você classifica uma mensagem de uma pessoa para agentes de IA.',
  'Decida se ela é um comando de controle do sistema ou uma mensagem comum para o agente.',
  'Intenções: stop (parar a run em andamento agora), continue (liberar uma run pausada), pause_all (pausar todos os agentes), resume_all (retomar todos),',
  'pause_agent e resume_agent (pausar ou retomar um agente específico), read_only_on e read_only_off (ligar ou desligar o modo só leitura), none (mensagem comum).',
  'Pedidos sobre o conteúdo ("pare de falar de crypto", "pausa no assunto X") são none.',
  'target é o slug do agente quando a mensagem nomeia um, senão null. confidence vai de 0 a 1.',
].join('\n');
