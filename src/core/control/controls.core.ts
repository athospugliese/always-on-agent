import type { InboxEvent, ReplyTarget } from '../inbox/inbox.types';
import { z } from 'zod';
import { assertNever } from '../shared/assert-never';
import type { ControlIntent } from './control.core';
import type { AgentId } from '../shared/ids';

export type Controls = Readonly<{ orgPaused: boolean; orgReadOnly: boolean; agentPaused: boolean; agentReadOnly: boolean }>;

export type ControlFlag = 'paused' | 'read_only';

export const isPaused = (controls: Controls): boolean => controls.orgPaused || controls.agentPaused;

export const isReadOnly = (controls: Controls): boolean => controls.orgReadOnly || controls.agentReadOnly;

export type ControlEffect =
  | Readonly<{ kind: 'run'; intent: 'none' | 'continue' }>
  | Readonly<{ kind: 'stop'; agentId: AgentId; anyConversation: boolean }>
  | Readonly<{ kind: 'org'; flag: ControlFlag; value: boolean }>
  | Readonly<{ kind: 'agent'; agentId: AgentId; flag: ControlFlag; value: boolean }>
  | Readonly<{ kind: 'unknownAgent'; target: string }>;

export const planControl = (
  decision: Readonly<{ intent: ControlIntent; target: string | null }>,
  eventAgentId: AgentId,
  resolveTarget: (slug: string) => AgentId | null,
): ControlEffect => {
  const targetId = decision.target === null ? eventAgentId : resolveTarget(decision.target);
  if (decision.target !== null && targetId === null) {
    return { kind: 'unknownAgent', target: decision.target };
  }
  const agentId = targetId ?? eventAgentId;
  switch (decision.intent) {
    case 'none':
    case 'continue':
      return { kind: 'run', intent: decision.intent };
    case 'stop':
      return { kind: 'stop', agentId, anyConversation: decision.target !== null };
    case 'pause_all':
      return { kind: 'org', flag: 'paused', value: true };
    case 'resume_all':
      return { kind: 'org', flag: 'paused', value: false };
    case 'pause_agent':
      return { kind: 'agent', agentId, flag: 'paused', value: true };
    case 'resume_agent':
      return { kind: 'agent', agentId, flag: 'paused', value: false };
    case 'read_only_on':
    case 'read_only_off':
      return decision.target === null
        ? { kind: 'org', flag: 'read_only', value: decision.intent === 'read_only_on' }
        : { kind: 'agent', agentId, flag: 'read_only', value: decision.intent === 'read_only_on' };
    default:
      return assertNever(decision.intent);
  }
};

const ALREADY_IN_PLACE = 'Entendi, mas isso já estava assim. Nada mudou.';

export const controlNotice = (effect: ControlEffect, changed: boolean, agentName: string): string | null => {
  switch (effect.kind) {
    case 'run':
      return null;
    case 'stop':
      return changed ? null : 'Não havia nenhuma run em andamento nesta conversa.';
    case 'unknownAgent':
      return `Não achei nenhum agente chamado ${effect.target}.`;
    case 'org':
      if (!changed) {
        return ALREADY_IN_PLACE;
      }
      if (effect.flag === 'paused') {
        return effect.value
          ? 'Entendi: pausar tudo. Nenhum agente começa uma run até você mandar "retomar tudo".'
          : 'Entendi: retomar tudo. Ocorrências de rotina perdidas enquanto estava pausado foram puladas.';
      }
      return effect.value
        ? 'Entendi: modo só leitura para todos os agentes. Eles só leem e respondem até você mandar "modo escrita".'
        : 'Entendi: modo escrita de volta para todos os agentes.';
    case 'agent':
      if (!changed) {
        return ALREADY_IN_PLACE;
      }
      if (effect.flag === 'paused') {
        return effect.value
          ? `Entendi: pausar ${agentName}. As mensagens para ele esperam até "${agentName} retomar".`
          : `Entendi: ${agentName} retomado.`;
      }
      return effect.value
        ? `Entendi: ${agentName} em modo só leitura.`
        : `Entendi: ${agentName} de volta ao modo escrita.`;
    default:
      return assertNever(effect);
  }
};

const replySchema = z.object({ channelId: z.string(), replyChannel: z.string().optional() });

export const replyTargetOfMessage = (event: Pick<InboxEvent, 'payload' | 'source'>): ReplyTarget | null => {
  const parsed = replySchema.safeParse(event.payload);
  return parsed.success ? { channel: parsed.data.replyChannel ?? event.source, address: parsed.data.channelId } : null;
};
