import { z } from 'zod';
import { err, ok, type Result } from '../shared/result';
import type { BudgetLimits } from '../guards/budget.core';
import { priceOf } from '../usage/model-pricing.core';
import type { WindowLimits } from '../session/window.core';
import type { CompactionLimits } from '../session/compaction.core';
import type { AgentLimits } from '../agents/agent-limits.core';
import { LOOP_LIMITS } from '../guards/loop.core';
import type { InjectedLimits } from '../memory/memory.core';

const envSchema = z.object({
  DATABASE_URL: z.string().min(1).default('postgresql://agent:agent@localhost:5432/agent'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  QUEUE_PREFIX: z.string().regex(/^[a-z0-9-]+$/).default('agent'),
  PORT: z.coerce.number().int().positive().default(3000),
  OPENAI_MODEL_FAST: z.string().min(1).default('gpt-6-luna'),
  OPENAI_MODEL_STRONG: z.string().min(1).default('gpt-6.1-sol'),
  AGENT_MAX_TURNS: z.coerce.number().int().positive().default(10),
  RUN_MAX_ATTEMPTS: z.coerce.number().int().positive().default(3),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  SWEEP_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
  DEFAULT_REPLY_TARGET: z
    .string()
    .regex(/^[a-z0-9-]+:[A-Za-z0-9_-]+$/)
    .optional(),
  DEFAULT_TIMEZONE: z.string().min(1).default('America/Sao_Paulo'),
  RUN_TRIGGER_DELAY_MS: z.coerce.number().int().nonnegative().default(1_000),
  STALE_PENDING_MS: z.coerce.number().int().positive().default(10_000),
  STALE_PROCESSING_MS: z.coerce.number().int().positive().default(300_000),
  RUN_CONCURRENCY: z.coerce.number().int().positive().default(5),
  DB_POOL_MAX: z.coerce.number().int().positive().default(20),
  RUN_BUDGET_USD: z.coerce.number().positive().default(0.25),
  MONTHLY_BUDGET_USD: z.coerce.number().positive().default(10),
  RUN_BUDGET_AUTO_RELEASES: z.coerce.number().int().nonnegative().default(2),
  RUN_MAX_DURATION_MS: z.coerce.number().int().positive().default(120_000),
  ROUTINE_BUDGET_FLOOR_USD: z.coerce.number().positive().default(0.25),
  ROUTINE_HEARTBEAT_MS: z.coerce.number().int().positive().default(900_000),
  STALE_TOOL_RESULT_TURNS: z.coerce.number().int().positive().default(3),
  TOOL_OUTPUT_MAX_BYTES: z.coerce.number().int().positive().default(40 * 1024),
  INJECTED_MAX_LINES: z.coerce.number().int().positive().default(200),
  INJECTED_MAX_BYTES: z.coerce.number().int().positive().default(16 * 1024),
  COMPACTION_TOKENS: z.coerce.number().int().positive().default(24_000),
  WINDOW_RECENT_ITEMS: z.coerce.number().int().positive().default(20),
  DREAM_WIKI_MAX_RATIO: z.coerce.number().positive().default(0.5),
  MEMORY_EXTRACT: z.stringbool().default(true),
});

const parseReplyTarget = (raw: string | undefined): Readonly<{ channel: string; address: string }> | null => {
  const separator = raw?.indexOf(':') ?? -1;
  return raw === undefined || separator <= 0
    ? null
    : { channel: raw.slice(0, separator), address: raw.slice(separator + 1) };
};

export type AppConfig = Readonly<{
  databaseUrl: string;
  redisUrl: string;
  queuePrefix: string;
  port: number;
  modelFast: string;
  modelStrong: string;
  agentMaxTurns: number;
  runMaxAttempts: number;
  outboxMaxAttempts: number;
  sweepIntervalMs: number;
  runTriggerDelayMs: number;
  defaultTimezone: string;
  defaultReplyTo: Readonly<{ channel: string; address: string }> | null;
  stalePendingMs: number;
  staleProcessingMs: number;
  runConcurrency: number;
  dbPoolMax: number;
  budget: BudgetLimits;
  runMaxDurationMs: number;
  routineBudgetFloorUsd: number;
  routineHeartbeatMs: number;
  window: WindowLimits;
  injected: InjectedLimits;
  compaction: CompactionLimits;
  limits: AgentLimits;
  dreamWikiMaxRatio: number;
  memoryExtract: boolean;
}>;

export type ConfigError = Readonly<{ kind: 'invalidEnv'; issues: ReadonlyArray<string> }>;

export const parseConfig = (env: Readonly<Record<string, string | undefined>>): Result<AppConfig, ConfigError> => {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    return err({
      kind: 'invalidEnv',
      issues: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    });
  }
  const values = parsed.data;
  const unpriced = [
    { variable: 'OPENAI_MODEL_FAST', model: values.OPENAI_MODEL_FAST },
    { variable: 'OPENAI_MODEL_STRONG', model: values.OPENAI_MODEL_STRONG },
  ].filter((entry) => !priceOf(entry.model).ok);
  if (unpriced.length > 0) {
    return err({
      kind: 'invalidEnv',
      issues: unpriced.map((entry) => `${entry.variable}: model ${entry.model} has no price in MODEL_PRICES`),
    });
  }
  return ok({
    databaseUrl: values.DATABASE_URL,
    redisUrl: values.REDIS_URL,
    queuePrefix: values.QUEUE_PREFIX,
    port: values.PORT,
    modelFast: values.OPENAI_MODEL_FAST,
    modelStrong: values.OPENAI_MODEL_STRONG,
    agentMaxTurns: values.AGENT_MAX_TURNS,
    runMaxAttempts: values.RUN_MAX_ATTEMPTS,
    outboxMaxAttempts: values.OUTBOX_MAX_ATTEMPTS,
    sweepIntervalMs: values.SWEEP_INTERVAL_MS,
    runTriggerDelayMs: values.RUN_TRIGGER_DELAY_MS,
    defaultTimezone: values.DEFAULT_TIMEZONE,
    defaultReplyTo: parseReplyTarget(values.DEFAULT_REPLY_TARGET),
    stalePendingMs: values.STALE_PENDING_MS,
    staleProcessingMs: values.STALE_PROCESSING_MS,
    runConcurrency: values.RUN_CONCURRENCY,
    dbPoolMax: values.DB_POOL_MAX,
    budget: {
      perRunUsd: values.RUN_BUDGET_USD,
      monthlyUsd: values.MONTHLY_BUDGET_USD,
      autoReleases: values.RUN_BUDGET_AUTO_RELEASES,
    },
    runMaxDurationMs: values.RUN_MAX_DURATION_MS,
    routineBudgetFloorUsd: values.ROUTINE_BUDGET_FLOOR_USD,
    routineHeartbeatMs: values.ROUTINE_HEARTBEAT_MS,
    window: { staleToolResultTurns: values.STALE_TOOL_RESULT_TURNS, toolOutputBytes: values.TOOL_OUTPUT_MAX_BYTES },
    injected: { maxLines: values.INJECTED_MAX_LINES, maxBytes: values.INJECTED_MAX_BYTES },
    compaction: { tokens: values.COMPACTION_TOKENS, recentItems: values.WINDOW_RECENT_ITEMS },
    dreamWikiMaxRatio: values.DREAM_WIKI_MAX_RATIO,
    memoryExtract: values.MEMORY_EXTRACT,
    limits: {
      maxTurns: values.AGENT_MAX_TURNS,
      maxDurationMs: values.RUN_MAX_DURATION_MS,
      perRunUsd: values.RUN_BUDGET_USD,
      autoReleases: values.RUN_BUDGET_AUTO_RELEASES,
      loop: LOOP_LIMITS,
      window: { staleToolResultTurns: values.STALE_TOOL_RESULT_TURNS, toolOutputBytes: values.TOOL_OUTPUT_MAX_BYTES },
      compaction: { tokens: values.COMPACTION_TOKENS, recentItems: values.WINDOW_RECENT_ITEMS },
      injected: { maxLines: values.INJECTED_MAX_LINES, maxBytes: values.INJECTED_MAX_BYTES },
    },
  });
};
