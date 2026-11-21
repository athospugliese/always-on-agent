import { z } from 'zod';

declare const idBrand: unique symbol;

type Id<Name extends string> = string & { readonly [idBrand]: Name };

export type OrgId = Id<'OrgId'>;
export const orgIdOf = (value: string): OrgId => value as OrgId;
export const orgIdSchema = z.string().min(1).transform(orgIdOf);

export type PersonId = Id<'PersonId'>;
export const personIdOf = (value: string): PersonId => value as PersonId;
export const personIdSchema = z.string().min(1).transform(personIdOf);

export type AgentId = Id<'AgentId'>;
export const agentIdOf = (value: string): AgentId => value as AgentId;
export const agentIdSchema = z.string().min(1).transform(agentIdOf);

export type AgentVersionId = Id<'AgentVersionId'>;
export const agentVersionIdOf = (value: string): AgentVersionId => value as AgentVersionId;
export const agentVersionIdSchema = z.string().min(1).transform(agentVersionIdOf);

export type ConversationId = Id<'ConversationId'>;
export const conversationIdOf = (value: string): ConversationId => value as ConversationId;
export const conversationIdSchema = z.string().min(1).transform(conversationIdOf);

export type EventId = Id<'EventId'>;
export const eventIdOf = (value: string): EventId => value as EventId;
export const eventIdSchema = z.string().min(1).transform(eventIdOf);

export type RunId = Id<'RunId'>;
export const runIdOf = (value: string): RunId => value as RunId;
export const runIdSchema = z.string().min(1).transform(runIdOf);

export type SessionId = Id<'SessionId'>;
export const sessionIdOf = (value: string): SessionId => value as SessionId;
export const sessionIdSchema = z.string().min(1).transform(sessionIdOf);

export type ApprovalId = Id<'ApprovalId'>;
export const approvalIdOf = (value: string): ApprovalId => value as ApprovalId;
export const approvalIdSchema = z.string().min(1).transform(approvalIdOf);

export type TimerId = Id<'TimerId'>;
export const timerIdOf = (value: string): TimerId => value as TimerId;
export const timerIdSchema = z.string().min(1).transform(timerIdOf);

export type RoutineId = Id<'RoutineId'>;
export const routineIdOf = (value: string): RoutineId => value as RoutineId;
export const routineIdSchema = z.string().min(1).transform(routineIdOf);

export type OutboxId = Id<'OutboxId'>;
export const outboxIdOf = (value: string): OutboxId => value as OutboxId;
export const outboxIdSchema = z.string().min(1).transform(outboxIdOf);
