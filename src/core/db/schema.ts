import { sql } from 'drizzle-orm';
import {
  bigint,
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

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export const orgs = pgTable('orgs', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const people = pgTable('people', {
  id: uuid('id').primaryKey(),
  orgId: uuid('org_id')
    .notNull()
    .references(() => orgs.id),
  displayName: text('display_name').notNull(),
  createdAt: createdAt(),
});

export const personIdentities = pgTable(
  'person_identities',
  {
    personId: uuid('person_id')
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
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => orgs.id),
    slug: text('slug').notNull(),
    displayName: text('display_name').notNull(),
    avatarUrl: text('avatar_url'),
    homeConversationId: uuid('home_conversation_id').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('agents_org_slug_key').on(table.orgId, table.slug),
    check('agents_status_check', sql`${table.status} in ('active', 'disabled')`),
  ],
);

export const agentVersions = pgTable(
  'agent_versions',
  {
    id: uuid('id').primaryKey(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id),
    version: integer('version').notNull(),
    instructions: text('instructions').notNull(),
    model: text('model').notNull(),
    toolNames: text('tool_names').array().notNull(),
    toolConfig: jsonb('tool_config').notNull().default({}),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('agent_versions_agent_version_key').on(table.agentId, table.version),
    check('agent_versions_model_check', sql`${table.model} in ('fast', 'strong')`),
  ],
);

export const agentActiveVersions = pgTable('agent_active_versions', {
  agentId: uuid('agent_id')
    .primaryKey()
    .references(() => agents.id),
  agentVersionId: uuid('agent_version_id')
    .notNull()
    .references(() => agentVersions.id),
  updatedAt: updatedAt(),
});

export const events = pgTable(
  'events',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id').notNull(),
    agentId: uuid('agent_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    personId: uuid('person_id'),
    source: text('source').notNull(),
    schemaVersion: integer('schema_version').notNull().default(1),
    sourceId: text('source_id').notNull(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    runId: uuid('run_id'),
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
    check('events_status_check', sql`${table.status} in ('pending', 'processing', 'done', 'failed')`),
  ],
);

export const timers = pgTable(
  'timers',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id').notNull(),
    agentId: uuid('agent_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    personId: uuid('person_id'),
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
    check('timers_kind_check', sql`${table.kind} in ('followup', 'schedule')`),
    check('timers_status_check', sql`${table.status} in ('active', 'done', 'cancelled')`),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id').notNull(),
    agentId: uuid('agent_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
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
    check('sessions_pause_reason_check', sql`${table.pauseReason} is null or ${table.pauseReason} in ('response', 'monthly')`),
    check('sessions_pause_reason_status_check', sql`(${table.pauseReason} is null) = (${table.status} <> 'paused')`),
  ],
);

export const sessionItems = pgTable(
  'session_items',
  {
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    item: jsonb('item').notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.seq] })],
);

export const memory = pgTable(
  'memory',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id').notNull(),
    scope: text('scope').notNull(),
    agentId: uuid('agent_id'),
    personId: uuid('person_id'),
    path: text('path').notNull(),
    content: text('content').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('memory_scope_path_key')
      .on(table.orgId, table.scope, table.agentId, table.personId, table.path)
      .nullsNotDistinct(),
    index('memory_org_idx').on(table.orgId),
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
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id').notNull(),
    agentId: uuid('agent_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    channel: text('channel').notNull(),
    kind: text('kind').notNull(),
    body: jsonb('body').notNull(),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    runId: uuid('run_id').notNull(),
    createdAt: createdAt(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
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
    id: uuid('id').primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
    orgId: uuid('org_id').notNull(),
    agentId: uuid('agent_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    personId: uuid('person_id'),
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
    runId: uuid('run_id').notNull(),
    orgId: uuid('org_id').notNull(),
    agentId: uuid('agent_id').notNull(),
    agentVersionId: uuid('agent_version_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    originEventId: uuid('origin_event_id'),
    model: text('model').notNull(),
    modelCalls: integer('model_calls').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    cachedInputTokens: integer('cached_input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    durationMs: integer('duration_ms').notNull(),
    costUsd: numeric('cost_usd', { precision: 14, scale: 8, mode: 'number' }).notNull(),
    outcome: text('outcome').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('run_usage_run_id_key').on(table.runId),
    index('run_usage_agent_created_idx').on(table.agentId, table.createdAt),
    check(
      'run_usage_outcome_check',
      sql`${table.outcome} in ('completed', 'deferred', 'paused', 'stopped', 'retry', 'failed')`,
    ),
  ],
);
