import { sql } from 'drizzle-orm';
import {
  bigint,
  customType,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type {
  AgentId,
  AgentVersionId,
  ApprovalId,
  ConversationId,
  EventId,
  OrgId,
  OutboxId,
  PersonId,
  RoutineId,
  RunId,
  SessionId,
  TimerId,
} from '../shared/ids';

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export const orgs = pgTable('orgs', {
  id: uuid('id').$type<OrgId>().primaryKey(),
  name: text('name').notNull(),
  paused: boolean('paused').notNull().default(false),
  readOnly: boolean('read_only').notNull().default(false),
  controlsChangedAt: timestamp('controls_changed_at', { withTimezone: true }),
  controlsChangedBy: uuid('controls_changed_by').$type<PersonId>(),
  createdAt: createdAt(),
});

export const people = pgTable('people', {
  id: uuid('id').$type<PersonId>().primaryKey(),
  orgId: uuid('org_id').$type<OrgId>()
    .notNull()
    .references(() => orgs.id),
  displayName: text('display_name').notNull(),
  createdAt: createdAt(),
});

export const personIdentities = pgTable(
  'person_identities',
  {
    personId: uuid('person_id').$type<PersonId>()
      .notNull()
      .references(() => people.id),
    provider: text('provider').notNull(),
    externalId: text('external_id').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.provider, table.externalId] }),
    index('person_identities_person_idx').on(table.personId),
  ],
);

export const agents = pgTable(
  'agents',
  {
    id: uuid('id').$type<AgentId>().primaryKey(),
    orgId: uuid('org_id').$type<OrgId>()
      .notNull()
      .references(() => orgs.id),
    slug: text('slug').notNull(),
    displayName: text('display_name').notNull(),
    avatarUrl: text('avatar_url'),
    homeConversationId: uuid('home_conversation_id').$type<ConversationId>().notNull(),
    status: text('status').notNull().default('active'),
    paused: boolean('paused').notNull().default(false),
    readOnly: boolean('read_only').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('agents_org_slug_key').on(table.orgId, table.slug),
    check('agents_status_check', sql`${table.status} in ('active', 'disabled', 'archived')`),
  ],
);

export const agentVersions = pgTable(
  'agent_versions',
  {
    id: uuid('id').$type<AgentVersionId>().primaryKey(),
    agentId: uuid('agent_id').$type<AgentId>()
      .notNull()
      .references(() => agents.id),
    version: integer('version').notNull(),
    description: text('description').notNull(),
    instructions: text('instructions').notNull(),
    model: text('model').notNull(),
    toolNames: text('tool_names').array().notNull(),
    toolConfig: jsonb('tool_config').notNull().default({}),
    limits: jsonb('limits').notNull().default({}),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('agent_versions_agent_version_key').on(table.agentId, table.version),
    check('agent_versions_model_check', sql`${table.model} in ('fast', 'strong')`),
  ],
);

export const agentActiveVersions = pgTable('agent_active_versions', {
  agentId: uuid('agent_id').$type<AgentId>()
    .primaryKey()
    .references(() => agents.id),
  agentVersionId: uuid('agent_version_id').$type<AgentVersionId>()
    .notNull()
    .references(() => agentVersions.id),
  updatedAt: updatedAt(),
});

export const events = pgTable(
  'events',
  {
    id: uuid('id').$type<EventId>().primaryKey(),
    orgId: uuid('org_id').$type<OrgId>().notNull(),
    agentId: uuid('agent_id').$type<AgentId>().notNull(),
    conversationId: uuid('conversation_id').$type<ConversationId>().notNull(),
    personId: uuid('person_id').$type<PersonId>(),
    source: text('source').notNull(),
    schemaVersion: integer('schema_version').notNull().default(1),
    sourceId: text('source_id').notNull(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    runId: uuid('run_id').$type<RunId>(),
    controlIntent: text('control_intent'),
    classifiedAt: timestamp('classified_at', { withTimezone: true }),
    createdAt: createdAt(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('events_agent_source_key').on(table.agentId, table.source, table.sourceId),
    index('events_inbox_status_created_idx').on(
      table.agentId,
      table.conversationId,
      table.status,
      table.createdAt,
    ),
    index('events_unclassified_idx')
      .on(table.agentId, table.conversationId, table.createdAt)
      .where(sql`${table.classifiedAt} is null and ${table.status} = 'pending'`),
    check('events_status_check', sql`${table.status} in ('pending', 'processing', 'done', 'failed', 'cancelled')`),
    check(
      'events_control_intent_check',
      sql`${table.controlIntent} is null or ${table.controlIntent} in ('none', 'stop', 'continue', 'pause_all', 'resume_all', 'pause_agent', 'resume_agent', 'read_only_on', 'read_only_off')`,
    ),
  ],
);

export const timers = pgTable(
  'timers',
  {
    id: uuid('id').$type<TimerId>().primaryKey(),
    orgId: uuid('org_id').$type<OrgId>().notNull(),
    agentId: uuid('agent_id').$type<AgentId>().notNull(),
    conversationId: uuid('conversation_id').$type<ConversationId>().notNull(),
    personId: uuid('person_id').$type<PersonId>(),
    routineId: uuid('routine_id').$type<RoutineId>().references(() => routines.id),
    kind: text('kind').notNull(),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    rrule: text('rrule'),
    timezone: text('timezone'),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: createdAt(),
  },
  (table) => [
    index('timers_status_due_idx').on(table.status, table.dueAt),
    uniqueIndex('timers_routine_key').on(table.routineId).where(sql`${table.routineId} is not null`),
    check('timers_kind_check', sql`${table.kind} in ('followup', 'schedule')`),
    check('timers_status_check', sql`${table.status} in ('active', 'done', 'cancelled')`),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').$type<SessionId>().primaryKey(),
    orgId: uuid('org_id').$type<OrgId>().notNull(),
    agentId: uuid('agent_id').$type<AgentId>().notNull(),
    conversationId: uuid('conversation_id').$type<ConversationId>().notNull(),
    status: text('status').notNull().default('active'),
    pendingState: text('pending_state'),
    pendingVersion: integer('pending_version').notNull().default(0),
    pauseReason: text('pause_reason'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('sessions_open_inbox_key')
      .on(table.agentId, table.conversationId)
      .where(sql`${table.status} <> 'closed'`),
    check('sessions_status_check', sql`${table.status} in ('active', 'awaiting_approval', 'paused', 'closed')`),
    check('sessions_pause_reason_check', sql`${table.pauseReason} is null or ${table.pauseReason} in ('response', 'monthly', 'turns', 'duration', 'routine_budget')`),
    check('sessions_pause_reason_status_check', sql`(${table.pauseReason} is null) = (${table.status} <> 'paused')`),
  ],
);

export const sessionItems = pgTable(
  'session_items',
  {
    sessionId: uuid('session_id').$type<SessionId>()
      .notNull()
      .references(() => sessions.id),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    kind: text('kind').notNull().default('item'),
    item: jsonb('item').notNull(),
    coversThroughSeq: bigint('covers_through_seq', { mode: 'number' }),
    checkpoint: jsonb('checkpoint'),
    search: tsvector('search').generatedAlwaysAs(sql`jsonb_to_tsvector('simple', item, '["string"]')`),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.seq] }),
    index('session_items_search_idx').using('gin', table.search),
    check('session_items_kind_check', sql`${table.kind} in ('item', 'summary')`),
    check('session_items_summary_check', sql`(${table.kind} = 'summary') = (${table.coversThroughSeq} is not null)`),
  ],
);

export const memory = pgTable(
  'memory',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id').$type<OrgId>().notNull(),
    scope: text('scope').notNull(),
    agentId: uuid('agent_id').$type<AgentId>(),
    personId: uuid('person_id').$type<PersonId>(),
    path: text('path').notNull(),
    content: text('content').notNull(),
    sources: jsonb('sources').notNull().default(sql`'[]'::jsonb`),
    search: tsvector('search').generatedAlwaysAs(sql`to_tsvector('simple', path || ' ' || content)`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('memory_scope_path_key')
      .on(table.orgId, table.scope, table.agentId, table.personId, table.path)
      .nullsNotDistinct(),
    index('memory_org_idx').on(table.orgId),
    index('memory_search_idx').using('gin', table.search),
    check('memory_scope_check', sql`${table.scope} in ('org', 'agent', 'person')`),
    check(
      'memory_scope_columns_check',
      sql`(${table.scope} = 'org' and ${table.agentId} is null and ${table.personId} is null)
        or (${table.scope} = 'agent' and ${table.agentId} is not null and ${table.personId} is null)
        or (${table.scope} = 'person' and ${table.agentId} is not null and ${table.personId} is not null)`,
    ),
  ],
);

export const outbox = pgTable(
  'outbox',
  {
    id: uuid('id').$type<OutboxId>().primaryKey(),
    orgId: uuid('org_id').$type<OrgId>().notNull(),
    agentId: uuid('agent_id').$type<AgentId>().notNull(),
    conversationId: uuid('conversation_id').$type<ConversationId>().notNull(),
    channel: text('channel').notNull(),
    kind: text('kind').notNull(),
    body: jsonb('body').notNull(),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    runId: uuid('run_id').$type<RunId>().notNull(),
    createdAt: createdAt(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    notifyOnFailure: boolean('notify_on_failure').notNull().default(true),
    carriesEffects: boolean('carries_effects').notNull().default(true),
  },
  (table) => [
    index('outbox_status_created_idx').on(table.status, table.createdAt),
    check('outbox_kind_check', sql`${table.kind} in ('message', 'approval_request')`),
    check('outbox_status_check', sql`${table.status} in ('pending', 'sent', 'failed')`),
  ],
);

export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').$type<ApprovalId>().primaryKey(),
    sessionId: uuid('session_id').$type<SessionId>()
      .notNull()
      .references(() => sessions.id),
    orgId: uuid('org_id').$type<OrgId>().notNull(),
    agentId: uuid('agent_id').$type<AgentId>().notNull(),
    conversationId: uuid('conversation_id').$type<ConversationId>().notNull(),
    personId: uuid('person_id').$type<PersonId>(),
    callId: text('call_id').notNull(),
    toolName: text('tool_name').notNull(),
    arguments: jsonb('arguments').notNull(),
    status: text('status').notNull().default('pending'),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('approvals_session_status_idx').on(table.sessionId, table.status),
    index('approvals_status_expires_idx').on(table.status, table.expiresAt),
    check('approvals_status_check', sql`${table.status} in ('pending', 'approved', 'rejected', 'expired')`),
  ],
);

export const runUsage = pgTable(
  'run_usage',
  {
    id: uuid('id').primaryKey(),
    runId: uuid('run_id').$type<RunId>().notNull(),
    orgId: uuid('org_id').$type<OrgId>().notNull(),
    agentId: uuid('agent_id').$type<AgentId>().notNull(),
    agentVersionId: uuid('agent_version_id').$type<AgentVersionId>().notNull(),
    conversationId: uuid('conversation_id').$type<ConversationId>().notNull(),
    originEventId: uuid('origin_event_id').$type<EventId>(),
    model: text('model').notNull(),
    modelCalls: integer('model_calls').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    cachedInputTokens: integer('cached_input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    durationMs: integer('duration_ms').notNull(),
    costUsd: numeric('cost_usd', { precision: 14, scale: 8, mode: 'number' }).notNull(),
    outcome: text('outcome').notNull(),
    cuts: jsonb('cuts').notNull().default(sql`'[]'::jsonb`),
    initiatorKind: text('initiator_kind').notNull(),
    initiatorId: uuid('initiator_id'),
    routineId: uuid('routine_id').$type<RoutineId>(),
    occurrenceDueAt: timestamp('occurrence_due_at', { withTimezone: true }),
    firstReplyMs: integer('first_reply_ms'),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('run_usage_run_id_key').on(table.runId),
    index('run_usage_agent_created_idx').on(table.agentId, table.createdAt),
    index('run_usage_routine_created_idx').on(table.routineId, table.createdAt),
    check(
      'run_usage_outcome_check',
      sql`${table.outcome} in ('sent', 'silent', 'deferred', 'paused', 'stopped', 'retry', 'failed')`,
    ),
    check(
      'run_usage_initiator_kind_check',
      sql`${table.initiatorKind} in ('person', 'routine', 'handoff', 'system')`,
    ),
  ],
);

export const routines = pgTable(
  'routines',
  {
    id: uuid('id').$type<RoutineId>().primaryKey(),
    orgId: uuid('org_id').$type<OrgId>()
      .notNull()
      .references(() => orgs.id),
    agentId: uuid('agent_id').$type<AgentId>()
      .notNull()
      .references(() => agents.id),
    slug: text('slug').notNull(),
    conversationId: uuid('conversation_id').$type<ConversationId>().notNull(),
    ownerPersonId: uuid('owner_person_id').$type<PersonId>()
      .notNull()
      .references(() => people.id),
    rrule: text('rrule').notNull(),
    timezone: text('timezone'),
    initialMessage: text('initial_message').notNull(),
    replyTo: jsonb('reply_to').notNull(),
    alertTo: jsonb('alert_to'),
    budgetUsd: numeric('budget_usd', { precision: 14, scale: 8, mode: 'number' }),
    maxDurationMs: integer('max_duration_ms'),
    memoryAccess: jsonb('memory_access').notNull(),
    requiredFiles: jsonb('required_files').notNull().default(sql`'[]'::jsonb`),
    allowedTools: text('allowed_tools').array().notNull().default(sql`'{}'::text[]`),
    allowedDestinations: text('allowed_destinations').array().notNull().default(sql`'{}'::text[]`),
    status: text('status').notNull().default('active'),
    eventKind: text('event_kind').notNull().default('timer.due'),
    sourceHash: text('source_hash').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('routines_org_slug_key').on(table.orgId, table.slug),
    check('routines_status_check', sql`${table.status} in ('active', 'disabled')`),
    check('routines_event_kind_check', sql`${table.eventKind} in ('timer.due', 'memory.dream')`),
  ],
);

export const routineAlerts = pgTable(
  'routine_alerts',
  {
    routineId: uuid('routine_id').$type<RoutineId>()
      .notNull()
      .references(() => routines.id),
    occurrenceDueAt: timestamp('occurrence_due_at', { withTimezone: true }).notNull(),
    alertedAt: timestamp('alerted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.routineId, table.occurrenceDueAt] })],
);

export const stopRequests = pgTable(
  'stop_requests',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id').$type<OrgId>().notNull(),
    conversationId: uuid('conversation_id').$type<ConversationId>(),
    agentId: uuid('agent_id').$type<AgentId>(),
    eventId: uuid('event_id').$type<EventId>().notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
  },
  (table) => [
    index('stop_requests_open_idx').on(table.agentId).where(sql`${table.consumedAt} is null`),
    check('stop_requests_target_check', sql`${table.conversationId} is not null or ${table.agentId} is not null`),
  ],
);

export const pendingMemoryWrites = pgTable(
  'pending_memory_writes',
  {
    id: uuid('id').primaryKey(),
    runId: uuid('run_id').$type<RunId>().notNull(),
    orgId: uuid('org_id').$type<OrgId>().notNull(),
    scope: text('scope').notNull(),
    agentId: uuid('agent_id').$type<AgentId>(),
    personId: uuid('person_id').$type<PersonId>(),
    path: text('path').notNull(),
    content: text('content').notNull(),
    expectedUpdatedAt: timestamp('expected_updated_at', { withTimezone: true, mode: 'string' }),
    status: text('status').notNull().default('pending'),
    createdAt: createdAt(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (table) => [
    index('pending_memory_writes_run_idx').on(table.runId, table.status),
    check('pending_memory_writes_scope_check', sql`${table.scope} in ('org', 'agent', 'person')`),
    check('pending_memory_writes_status_check', sql`${table.status} in ('pending', 'applied', 'discarded')`),
    check(
      'pending_memory_writes_scope_shape_check',
      sql`(${table.scope} = 'org' and ${table.agentId} is null and ${table.personId} is null) or (${table.scope} = 'agent' and ${table.agentId} is not null and ${table.personId} is null) or (${table.scope} = 'person' and ${table.agentId} is not null and ${table.personId} is not null)`,
    ),
  ],
);
