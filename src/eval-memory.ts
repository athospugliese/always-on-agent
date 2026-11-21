import './core/agent/tracing-bootstrap';
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { Module, type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { serializeAgentDefinition, parseAgentDefinition } from './core/agents/agent-definition.core';
import { AgentImportService } from './core/agents/agent-import.service';
import { describeAgentImportError } from './core/agents/agents.errors';
import { APP_CONFIG } from './core/config/config.module';
import type { AppConfig } from './core/config/config.core';
import { CoreModule } from './core/core.module';
import { DB, type Database } from './core/db/db.module';
import {
  agentActiveVersions,
  agents,
  agentVersions,
  approvals,
  events,
  memory,
  orgs,
  outbox,
  people,
  runUsage,
  sessionItems,
  sessions,
} from './core/db/schema';
import { InboxService } from './core/inbox/inbox.service';
import { OrgRepository } from './core/org/org.repository';
import { agentIdOf, conversationIdOf, orgIdOf, personIdOf, type AgentId, type ConversationId, type OrgId, type PersonId } from './core/shared/ids';
import {
  evalDatabaseUrl,
  gradeReply,
  parseSuite,
  renderReport,
  type CaseResult,
  type EvalMode,
  type MemoryEvalCase,
} from './eval-memory.core';
import { ChatModule } from './features/chat/chat.module';
import { TimersModule } from './features/timers/timers.module';

const CASES_PATH = 'evals/memory/cases.json';
const REPORT_PATH = 'evals/memory/report.md';
const AGENT_SOURCE = 'agents/arquivista.md';
const FILLER_ITEMS = 60;
const FILLER_TEXT = 'Anotação de rotina sem importância sobre o dia, só para encher a conversa. '.repeat(50);
const WAIT_MS = 120_000;

@Module({ imports: [CoreModule, ChatModule, TimersModule] })
class EvalMemoryModule {}

type EvalContext = Readonly<{
  app: INestApplicationContext;
  db: Database;
  orgId: OrgId;
  personId: PersonId;
  agentId: AgentId;
}>;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const waitFor = async (check: () => Promise<boolean>, what: string): Promise<void> => {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await sleep(500);
  }
  throw new Error(`eval: tempo esgotado esperando ${what}`);
};

const settled = async (context: EvalContext, conversationId: ConversationId): Promise<boolean> => {
  const rows = await context.db.select({ status: events.status }).from(events).where(eq(events.conversationId, conversationId));
  return rows.length > 0 && rows.every((row) => row.status === 'done' || row.status === 'failed' || row.status === 'cancelled');
};

const say = async (context: EvalContext, conversationId: ConversationId, text: string): Promise<void> => {
  await context.app.get(InboxService).enqueue({
    scope: { orgId: context.orgId, agentId: context.agentId, conversationId, personId: context.personId },
    source: 'eval',
    sourceId: randomUUID(),
    kind: 'message.received',
    schemaVersion: 2,
    payload: { channelId: 'eval', text, replyChannel: 'eval' },
  });
  await sleep(300);
  await waitFor(() => settled(context, conversationId), `a run de "${text.slice(0, 30)}"`);
  await approvePending(context, conversationId);
};

const approvePending = async (context: EvalContext, conversationId: ConversationId): Promise<void> => {
  for (let round = 0; round < 3; round += 1) {
    const pending = await context.db
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.conversationId, conversationId), eq(approvals.status, 'pending')));
    if (pending.length === 0) {
      return;
    }
    for (const approval of pending) {
      await context.app.get(InboxService).enqueue({
        scope: { orgId: context.orgId, agentId: context.agentId, conversationId, personId: context.personId },
        source: 'eval',
        sourceId: `approval:${approval.id}`,
        kind: 'approval.decided',
        schemaVersion: 2,
        payload: { approvalId: approval.id, verdict: 'approved', decidedBy: 'eval', replyTo: { channel: 'eval', address: 'eval' } },
      });
    }
    await sleep(300);
    await waitFor(() => settled(context, conversationId), 'a retomada da aprovação');
  }
};

const sessionOf = async (context: EvalContext, conversationId: ConversationId) =>
  (await context.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.conversationId, conversationId)))[0]?.id ?? null;

const lastSeq = async (context: EvalContext, conversationId: ConversationId): Promise<number> => {
  const sessionId = await sessionOf(context, conversationId);
  if (sessionId === null) {
    return 0;
  }
  const [row] = await context.db
    .select({ seq: sql<number>`coalesce(max(${sessionItems.seq}), 0)::int` })
    .from(sessionItems)
    .where(eq(sessionItems.sessionId, sessionId));
  return row?.seq ?? 0;
};

const fillSession = async (context: EvalContext, conversationId: ConversationId): Promise<void> => {
  const sessionId = await sessionOf(context, conversationId);
  if (sessionId === null) {
    throw new Error('eval: sessão do caso não existe');
  }
  const start = (await lastSeq(context, conversationId)) + 1;
  await context.db.insert(sessionItems).values(
    Array.from({ length: FILLER_ITEMS }, (_, index) => ({
      sessionId,
      seq: start + index,
      item:
        index % 2 === 0
          ? { role: 'user', content: `${FILLER_TEXT}${String(index)}` }
          : { role: 'assistant', content: [{ type: 'output_text', text: `Ok, anotado (${String(index)}).` }] },
    })),
  );
};

const summaryText = async (context: EvalContext, conversationId: ConversationId): Promise<string | null> => {
  const sessionId = await sessionOf(context, conversationId);
  if (sessionId === null) {
    return null;
  }
  const rows = await context.db
    .select({ item: sessionItems.item })
    .from(sessionItems)
    .where(and(eq(sessionItems.sessionId, sessionId), eq(sessionItems.kind, 'summary')));
  return rows.length === 0 ? null : JSON.stringify(rows.at(-1)?.item);
};

const probeItems = async (context: EvalContext, conversationId: ConversationId, afterSeq: number): Promise<ReadonlyArray<unknown>> => {
  const sessionId = await sessionOf(context, conversationId);
  if (sessionId === null) {
    return [];
  }
  const rows = await context.db
    .select({ item: sessionItems.item })
    .from(sessionItems)
    .where(and(eq(sessionItems.sessionId, sessionId), gt(sessionItems.seq, afterSeq)));
  return rows.map((row) => row.item);
};

const repliesAfter = async (context: EvalContext, conversationId: ConversationId, since: Date): Promise<string> => {
  const rows = await context.db
    .select({ body: outbox.body })
    .from(outbox)
    .where(and(eq(outbox.conversationId, conversationId), gt(outbox.createdAt, since)));
  return rows
    .map((row) => {
      const body = row.body as { text?: unknown };
      return typeof body.text === 'string' ? body.text : '';
    })
    .join('\n');
};

const costSince = async (context: EvalContext, since: Date): Promise<number> => {
  const [row] = await context.db
    .select({ cost: sql<number>`coalesce(sum(${runUsage.costUsd}), 0)::float` })
    .from(runUsage)
    .where(and(eq(runUsage.orgId, context.orgId), gt(runUsage.createdAt, since)));
  return row?.cost ?? 0;
};

const READ_TOOLS = /"name":"(memory_read|memory_search)"/;

const runCase = async (context: EvalContext, evalCase: MemoryEvalCase, mode: EvalMode): Promise<CaseResult> => {
  const started = new Date();
  const conversationId = conversationIdOf(randomUUID());
  for (const text of evalCase.setup) {
    await say(context, conversationId, text);
  }
  let survivedSummary: boolean | null = null;
  if (evalCase.compact) {
    await fillSession(context, conversationId);
    await say(context, conversationId, 'Ok, seguimos.');
    await waitFor(async () => (await summaryText(context, conversationId)) !== null, 'o resumo da sessão');
    const summary = (await summaryText(context, conversationId)) ?? '';
    survivedSummary = evalCase.marked.every((fact) => summary.toLowerCase().includes(fact.toLowerCase()));
  }
  if (mode === 'without') {
    await context.db.delete(memory).where(and(eq(memory.orgId, context.orgId), eq(memory.agentId, context.agentId)));
  }
  const beforeProbe = await lastSeq(context, conversationId);
  const probeAt = new Date();
  await say(context, conversationId, evalCase.probe);
  const reply = await repliesAfter(context, conversationId, probeAt);
  const items = await probeItems(context, conversationId, beforeProbe);
  return {
    id: evalCase.id,
    title: evalCase.title,
    mode,
    reply,
    grade: gradeReply(reply, evalCase.expect),
    readMemory: items.some((item) => READ_TOOLS.test(JSON.stringify(item))),
    survivedSummary,
    costUsd: await costSince(context, started),
  };
};

const importEvalAgent = async (app: INestApplicationContext, orgId: OrgId, slug: string): Promise<AgentId> => {
  const source = parseAgentDefinition(await readFile(AGENT_SOURCE, 'utf8'));
  if (!source.ok) {
    throw new Error(`eval: ${AGENT_SOURCE} inválido`);
  }
  const imported = await app
    .get(AgentImportService)
    .importFile(serializeAgentDefinition({ ...source.value, slug, displayName: slug }), orgId);
  if (!imported.ok) {
    throw new Error(describeAgentImportError(imported.error));
  }
  const db = app.get<Database>(DB);
  const [row] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.orgId, orgId), eq(agents.slug, slug)));
  if (row === undefined) {
    throw new Error('eval: agente não importado');
  }
  return agentIdOf(row.id);
};

const cleanup = async (db: Database, orgId: OrgId, agentIds: ReadonlyArray<AgentId>): Promise<void> => {
  const owned = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.orgId, orgId));
  const sessionIds = owned.map((row) => row.id);
  if (sessionIds.length > 0) {
    await db.delete(approvals).where(inArray(approvals.sessionId, sessionIds));
    await db.delete(sessionItems).where(inArray(sessionItems.sessionId, sessionIds));
    await db.delete(sessions).where(inArray(sessions.id, sessionIds));
  }
  await db.delete(outbox).where(eq(outbox.orgId, orgId));
  await db.delete(runUsage).where(eq(runUsage.orgId, orgId));
  await db.delete(memory).where(eq(memory.orgId, orgId));
  await db.delete(events).where(eq(events.orgId, orgId));
  for (const agentId of agentIds) {
    await db.delete(agentActiveVersions).where(eq(agentActiveVersions.agentId, agentId));
    await db.delete(agentVersions).where(eq(agentVersions.agentId, agentId));
    await db.delete(agents).where(eq(agents.id, agentId));
  }
  await db.delete(people).where(eq(people.orgId, orgId));
  await db.delete(orgs).where(eq(orgs.id, orgId));
};

const main = async (): Promise<void> => {
  const suite = parseSuite(await readFile(CASES_PATH, 'utf8'));
  if (!suite.ok) {
    throw new Error(`eval: ${CASES_PATH}: ${suite.error}`);
  }
  const database = evalDatabaseUrl(process.env.DATABASE_URL ?? 'postgresql://agent:agent@localhost:5432/agent');
  if (!database.ok) {
    throw new Error(database.error);
  }
  process.env.DATABASE_URL = database.value;
  process.env.QUEUE_PREFIX = 'agent-eval';
  process.env.RUN_TRIGGER_DELAY_MS = '300';
  const pool = new Pool({ connectionString: database.value });
  try {
    await migrate(drizzle(pool), { migrationsFolder: 'drizzle' });
  } finally {
    await pool.end();
  }
  const app = await NestFactory.createApplicationContext(EvalMemoryModule, { logger: ['error', 'warn'] });
  const db = app.get<Database>(DB);
  const config = app.get<AppConfig>(APP_CONFIG);
  const orgId = orgIdOf(randomUUID());
  const personId = personIdOf(randomUUID());
  const agentIds: AgentId[] = [];
  const results: CaseResult[] = [];
  try {
    await db.transaction(async (tx) => {
      await app.get(OrgRepository).ensureOrg(tx, orgId, 'Org do eval de memória');
      await app.get(OrgRepository).ensurePerson(tx, { id: personId, orgId, displayName: 'Pessoa do eval' });
    });
    for (const mode of ['with', 'without'] as const) {
      const agentId = await importEvalAgent(app, orgId, `eval-memoria-${mode}-${randomUUID().slice(0, 6)}`);
      agentIds.push(agentId);
      const context: EvalContext = { app, db, orgId, personId, agentId };
      for (const evalCase of suite.value.cases) {
        const result = await runCase(context, evalCase, mode);
        results.push(result);
        process.stdout.write(
          `${mode === 'with' ? 'com' : 'sem'} memória · ${result.id}: ${result.grade.pass ? 'ok' : `falhou (${result.grade.failures.join('; ')})`} · ${result.reply.replace(/\s+/g, ' ').slice(0, 160)}\n`,
        );
      }
    }
    const written = await db
      .select({ path: memory.path, scope: memory.scope, content: memory.content })
      .from(memory)
      .where(eq(memory.agentId, agentIds[0] ?? agentIdOf(randomUUID())));
    const refusals = await db
      .select({ item: sessionItems.item })
      .from(sessionItems)
      .innerJoin(sessions, eq(sessions.id, sessionItems.sessionId))
      .where(and(eq(sessions.agentId, agentIds[0] ?? agentIdOf(randomUUID())), sql`${sessionItems.item}::text like '%Erro:%'`));
    const report = renderReport(results, {
      model: config.modelFast,
      suiteVersion: suite.value.version,
      date: new Date().toISOString().slice(0, 10),
    });
    const memoryLines = [
      '## Memória gravada no modo com memória',
      '',
      ...written.map((file) => `- ${file.scope} · ${file.path}: ${file.content.replace(/\s+/g, ' ').slice(0, 140)}`),
      '',
      `Tools recusadas no modo com memória: ${String(refusals.length)}`,
      ...refusals.map((row) => `- ${JSON.stringify(row.item).slice(0, 220)}`),
      '',
    ].join('\n');
    await writeFile(REPORT_PATH, `${report}\n${memoryLines}`);
    process.stdout.write(`\n${memoryLines}\n`);
    process.stdout.write(`\n${report}\nRelatório gravado em ${REPORT_PATH}.\n`);
  } finally {
    await cleanup(db, orgId, agentIds);
    await app.close();
  }
};

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
