import { z } from 'zod';
import { MEMORY_SCOPE_ORDER } from '../memory/memory.core';
import { splitFrontmatter } from '../shared/frontmatter.core';
import { err, ok, type Result } from '../shared/result';
import { nextOccurrence } from '../scheduler/recurrence.core';
import { describeRecurrenceError } from '../scheduler/scheduler.errors';
import { MEMORY_ACCESS_LEVELS, type MemoryAccess, type RequiredFile, type Routine, type RoutineEventKind } from './routine.core';
import { dreamConversationOf } from '../memory/dream.core';
import type { RoutineDefinitionError, RoutineImportError } from './routines.errors';
import type { AgentId, ConversationId, OrgId, PersonId, RoutineId } from '../shared/ids';

export const DEFAULT_TARGET = 'default';

const targetSchema = z.union([z.literal(DEFAULT_TARGET), z.string().regex(/^[a-z0-9-]+:[A-Za-z0-9_-]+$/)]);
const accessLevel = z.enum(MEMORY_ACCESS_LEVELS);

const frontmatterSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  agent: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  schedule: z.string().min(1),
  timezone: z.string().min(1).nullish(),
  reply_to: targetSchema.default(DEFAULT_TARGET),
  alert_to: targetSchema.nullish(),
  budget_usd: z.number().positive().nullish(),
  max_duration_ms: z.number().int().positive().nullish(),
  memory: z
    .object({ org: accessLevel.default('read_only'), agent: accessLevel.default('read_write'), person: accessLevel.default('read_only') })
    .default({ org: 'read_only', agent: 'read_write', person: 'read_only' }),
  required_files: z.array(z.string().regex(/^(org|agent|person):.+$/)).default([]),
  allowed_tools: z.array(z.string().min(1)).default([]),
  allowed_destinations: z.array(targetSchema).default([]),
  status: z.enum(['active', 'disabled']).default('active'),
  event: z.enum(['timer.due', 'memory.dream']).default('timer.due'),
});

export type RoutineDefinition = Readonly<{
  slug: string;
  agentSlug: string;
  rrule: string;
  timezone: string | null;
  replyTo: string;
  alertTo: string | null;
  budgetUsd: number | null;
  maxDurationMs: number | null;
  memoryAccess: MemoryAccess;
  requiredFiles: ReadonlyArray<RequiredFile>;
  allowedTools: ReadonlyArray<string>;
  allowedDestinations: ReadonlyArray<string>;
  status: 'active' | 'disabled';
  eventKind: RoutineEventKind;
  initialMessage: string;
}>;

const toRequiredFile = (entry: string): RequiredFile => {
  const separator = entry.indexOf(':');
  const scope = MEMORY_SCOPE_ORDER.find((kind) => kind === entry.slice(0, separator)) ?? 'agent';
  return { scope, path: entry.slice(separator + 1) };
};

export const parseRoutineDefinition = (raw: string): Result<RoutineDefinition, RoutineDefinitionError> => {
  const split = splitFrontmatter(raw);
  if (!split.ok) {
    return split;
  }
  const parsed = frontmatterSchema.safeParse(split.value.header);
  if (!parsed.success) {
    return err({
      kind: 'invalidFields',
      issues: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    });
  }
  if (split.value.body.length === 0) {
    return err({ kind: 'emptyMessage' });
  }
  const fields = parsed.data;
  return ok({
    slug: fields.slug,
    agentSlug: fields.agent,
    rrule: fields.schedule,
    timezone: fields.timezone ?? null,
    replyTo: fields.reply_to,
    alertTo: fields.alert_to ?? null,
    budgetUsd: fields.budget_usd ?? null,
    maxDurationMs: fields.max_duration_ms ?? null,
    memoryAccess: fields.memory,
    requiredFiles: fields.required_files.map(toRequiredFile),
    allowedTools: fields.allowed_tools,
    allowedDestinations: fields.allowed_destinations,
    status: fields.status,
    eventKind: fields.event,
    initialMessage: split.value.body,
  });
};

export type TargetError = Readonly<{ kind: 'noDefaultTarget' }>;

export const resolveTarget = (
  target: string,
  fallback: Readonly<{ channel: string; address: string }> | null,
): Result<Readonly<{ channel: string; address: string }>, TargetError> => {
  if (target !== DEFAULT_TARGET) {
    const separator = target.indexOf(':');
    return ok({ channel: target.slice(0, separator), address: target.slice(separator + 1) });
  }
  return fallback === null ? err({ kind: 'noDefaultTarget' }) : ok(fallback);
};

export type RoutineImportContext = Readonly<{
  routineId: RoutineId;
  orgId: OrgId;
  agentId: AgentId;
  conversationId: ConversationId;
  ownerPersonId: PersonId;
  agentToolNames: ReadonlyArray<string>;
  defaultTarget: Readonly<{ channel: string; address: string }> | null;
  timezone: string;
  now: Date;
}>;

export type PlannedRoutine = Readonly<{ routine: Routine; firstDueAt: Date | null }>;

export const planRoutineImport = (
  definition: RoutineDefinition,
  context: RoutineImportContext,
): Result<PlannedRoutine, RoutineImportError> => {
  const replyTo = resolveTarget(definition.replyTo, context.defaultTarget);
  const alertTo = definition.alertTo === null ? ok(null) : resolveTarget(definition.alertTo, context.defaultTarget);
  if (!replyTo.ok || !alertTo.ok) {
    return err({ kind: 'noDefaultTarget' });
  }
  const outsideAgent = definition.allowedTools.filter((name) => !context.agentToolNames.includes(name));
  if (outsideAgent.length > 0) {
    return err({ kind: 'toolsNotInAgent', toolNames: outsideAgent });
  }
  const next = nextOccurrence(definition.rrule, definition.timezone ?? context.timezone, context.now, context.now);
  if (!next.ok) {
    return err({ kind: 'invalidSchedule', message: describeRecurrenceError(next.error) });
  }
  if (next.value === null && definition.status === 'active') {
    return err({ kind: 'neverFires' });
  }
  return ok({
    routine: {
      id: context.routineId,
      orgId: context.orgId,
      agentId: context.agentId,
      slug: definition.slug,
      conversationId: definition.eventKind === 'memory.dream' ? dreamConversationOf(context.agentId) : context.conversationId,
      ownerPersonId: context.ownerPersonId,
      rrule: definition.rrule,
      timezone: definition.timezone,
      initialMessage: definition.initialMessage,
      replyTo: replyTo.value,
      alertTo: alertTo.value,
      budgetUsd: definition.budgetUsd,
      maxDurationMs: definition.maxDurationMs,
      memoryAccess: definition.memoryAccess,
      requiredFiles: definition.requiredFiles,
      allowedTools: definition.allowedTools,
      allowedDestinations: definition.allowedDestinations,
      status: definition.status,
      eventKind: definition.eventKind,
      updatedAt: context.now,
    },
    firstDueAt: next.value,
  });
};
