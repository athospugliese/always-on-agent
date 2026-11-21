import { z } from 'zod';
import type { AgentIdentity, RoutingDecision } from '../agents/agents.core';
import type { Result } from '../shared/result';
import type { EventDescribeError } from './inbox.errors';
import type { AgentId, ApprovalId, ConversationId, EventId, OrgId, PersonId } from '../shared/ids';

export const MESSAGE_RECEIVED = 'message.received';

export const CURRENT_SCHEMA_VERSION = 2;
export const SUPPORTED_SCHEMA_VERSIONS: ReadonlyArray<number> = [1, 2];

export const replyTargetSchema = z.object({ channel: z.string(), address: z.string() });

export type ReplyTarget = Readonly<z.infer<typeof replyTargetSchema>>;

export type InboxKey = Readonly<{ agentId: AgentId; conversationId: ConversationId }>;

export type EventScope = Readonly<{
  orgId: OrgId;
  agentId: AgentId;
  conversationId: ConversationId;
  personId: PersonId | null;
}>;

export type NewEvent = Readonly<{
  scope: EventScope;
  source: string;
  sourceId: string;
  kind: string;
  schemaVersion: number;
  payload: unknown;
}>;

export type InboxEvent = Readonly<{
  id: EventId;
  scope: EventScope;
  source: string;
  sourceId: string;
  kind: string;
  schemaVersion: number;
  payload: unknown;
  attempts: number;
  createdAt: Date;
  controlIntent: string | null;
}>;

export type EventInput = Readonly<{ text: string; replyTo: ReplyTarget | null }>;

export interface EventHandler {
  readonly kind: string;
  describe(event: InboxEvent): Result<EventInput, EventDescribeError>;
}

export type EnqueueOutcome = 'enqueued' | 'duplicate';

export type IncomingMessage = Readonly<{
  provider: string;
  externalAuthorId: string;
  fallbackPersonId: PersonId;
  text: string;
  defaultAgentSlug: string;
  toEvent: (agent: AgentIdentity, personId: PersonId) => NewEvent;
}>;

export type RoutingReason = Extract<RoutingDecision, { kind: 'agent' }>['reason'];

export type IngestOutcome =
  | Readonly<{ kind: EnqueueOutcome; agent: AgentIdentity; reason: RoutingReason; personLinked: boolean }>
  | Readonly<{ kind: 'noOrg' }>
  | Readonly<{ kind: 'noAgent' }>;

export type IncomingDecision = Readonly<{
  approvalId: ApprovalId;
  toEvent: (scope: EventScope) => NewEvent;
}>;

export type DecisionOutcome = Readonly<{ kind: 'recorded' | 'duplicate' | 'unknownApproval' }>;
