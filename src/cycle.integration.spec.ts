import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { ConsoleLogger, type INestApplicationContext } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { Usage, UserError, type AgentOutputItem, type Model, type ModelRequest } from '@openai/agents';
import { assistantMessage, functionCall, modelError, ScriptedModel } from '@openai/agents/testing';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENT_MODEL } from './core/agent/agent.service';
import { AgentDirectory } from './core/agents/agent.directory';
import { AgentImportService } from './core/agents/agent-import.service';
import { serializeAgentDefinition } from './core/agents/agent-definition.core';
import { AgentLifecycleService } from './core/agents/agent-lifecycle.service';
import { routeToAgent } from './core/agents/agents.core';
import { describeAgentImportError } from './core/agents/agents.errors';
import { CoreModule } from './core/core.module';
import { DB, type Database } from './core/db/db.module';
import {
  agentActiveVersions,
  agentVersions,
  agents,
  approvals,
  events,
  memory,
  orgs,
  outbox,
  pendingMemoryWrites,
  people,
  routineAlerts,
  routines,
  runUsage,
  sessionItems,
  sessions,
  timers,
} from './core/db/schema';
import { RUN_PRIORITY, runJobId } from './core/inbox/inbox.core';
import { InboxService } from './core/inbox/inbox.service';
import { RUNS_QUEUE, TriggerService } from './core/trigger/trigger.service';
import { OrgRepository } from './core/org/org.repository';
import { ChannelRegistry } from './core/outbox/channel.registry';
import { ChatModule } from './features/chat/chat.module';
import { TimersModule } from './features/timers/timers.module';
import { WebhooksModule } from './features/webhooks/webhooks.module';
import { WebhookSender } from './features/webhooks/webhooks.sender';
import { SchedulerService } from './core/scheduler/scheduler.service';
import { TimerRepository } from './core/scheduler/timer.repository';
import { InboxRepository } from './core/inbox/inbox.repository';
import { HeartbeatService } from './core/routines/heartbeat.service';
import { CONTROL_CLASSIFIER } from './core/control/control-classifier';
import type { ControlClassification } from './core/control/control.core';
import { RoutineImportService } from './core/routines/routine-import.service';
import { MemoryRepository } from './core/memory/memory.repository';
import { RoutineRepository } from './core/routines/routine.repository';
import { SweepService } from './core/worker/sweep.service';
import { APP_CONFIG } from './core/config/config.module';
import { parseConfig, type AppConfig } from './core/config/config.core';
import { costOf, priceOf } from './core/usage/model-pricing.core';
import { dreamConversationOf } from './core/memory/dream.core';
import { RunUsageRepository } from './core/usage/run-usage.repository';
import {
  agentVersionIdOf,
  approvalIdOf,
  conversationIdOf,
  eventIdOf,
  orgIdOf,
  personIdOf,
  routineIdOf,
  runIdOf,
  sessionIdOf,
  timerIdOf,
  type AgentId,
  type ApprovalId,
  type ConversationId,
  type RoutineId,
} from './core/shared/ids';

const noted = (text: string): string => `${text}\nEvidência: mensagem do teste.\nStatus: confirmado.`;

const replyTurn = (text: string) => [
  [functionCall('send', { text }, { callId: `call-${randomUUID()}` })],
  [assistantMessage('ok')],
];

const waitFor = async (check: () => Promise<boolean>, timeoutMs = 20_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('condition not met in time');
};

describe.skipIf(process.env.INTEGRATION !== '1')('basic cycle', () => {
  const model = new ScriptedModel();
  let activeModel: Model = model;
  const routedModel = (routes: ReadonlyMap<string, ScriptedModel>): Model => {
    const pick = (request: ModelRequest): Model => {
      const input = JSON.stringify(request.input);
      return [...routes].find(([marker]) => input.includes(marker))?.[1] ?? model;
    };
    return {
      getResponse: (request) => pick(request).getResponse(request),
      getStreamedResponse: (request) => pick(request).getStreamedResponse(request),
    };
  };
  const posted: Array<Readonly<{ address: string; text: string }>> = [];
  const fakeWebhook = {
    channel: 'webhook',
    configure: () => undefined,
    names: () => ['anuncios'],
    send: (delivery: Readonly<{ address: string; text: string }>) => {
      posted.push({ address: delivery.address, text: delivery.text });
      return Promise.resolve({ ok: true as const, value: undefined });
    },
  };
  const extraction = { on: false };
  const configWithExtraction = (): AppConfig => {
    const parsed = parseConfig(process.env);
    if (!parsed.ok) {
      throw new Error(parsed.error.issues.join('; '));
    }
    return Object.defineProperty({ ...parsed.value }, 'memoryExtract', { get: () => extraction.on, enumerable: true });
  };
  const conversations: ConversationId[] = [];
  const seededAgents: AgentId[] = [];
  const classifier = {
    next: null as ControlClassification | null,
    classify(): Promise<ControlClassification | null> {
      const answer = classifier.next;
      classifier.next = null;
      return Promise.resolve(answer);
    },
  };
  const orgId = orgIdOf(randomUUID());
  const personId = personIdOf(randomUUID());
  let app: INestApplicationContext;
  let db: Database;
  let inbox: InboxService;
  let mainAgentId: AgentId;
  let otherAgentId: AgentId;

  const conversation = (): ConversationId => {
    const id = conversationIdOf(randomUUID());
    conversations.push(id);
    return id;
  };

  const scopeOf = (conversationId: ConversationId, agentId?: AgentId) => ({
    orgId,
    agentId: agentId ?? mainAgentId,
    conversationId,
    personId,
  });

  const message = (conversationId: ConversationId, sourceId: string, text: string, agentId?: AgentId) => ({
    scope: scopeOf(conversationId, agentId),
    source: 'discord',
    sourceId,
    kind: 'message.received',
    schemaVersion: 2,
    payload: { channelId: 'chan-test', text, replyChannel: 'discord' },
  });

  const eventsOf = (conversationId: ConversationId) =>
    db.select().from(events).where(eq(events.conversationId, conversationId));
  const outboxOf = (conversationId: ConversationId) =>
    db.select().from(outbox).where(eq(outbox.conversationId, conversationId));

  const seedAgent = async (
    slug: string,
    instructions: string,
    toolNames: ReadonlyArray<string>,
    toolConfig: Readonly<Record<string, unknown>> = {},
  ) => {
    const imported = await app.get(AgentImportService).importFile(
      serializeAgentDefinition({
        slug,
        displayName: slug,
        avatarUrl: null,
        description: `Agente de teste ${slug}.`,
        model: 'fast',
        toolNames,
        toolConfig,
        limits: {},
        instructions,
      }),
      orgId,
    );
    if (!imported.ok) {
      throw new Error(describeAgentImportError(imported.error));
    }
    const found = await app.get(AgentDirectory).findBySlug(orgId, slug);
    if (!found.ok) {
      throw new Error(`agent ${slug} was not imported`);
    }
    seededAgents.push(found.value.id);
    return found.value.id;
  };

  beforeAll(async () => {
    process.env.RUN_TRIGGER_DELAY_MS = '500';
    process.env.RUN_BUDGET_USD = '0.01';
    process.env.RUN_BUDGET_AUTO_RELEASES = '2';
    process.env.DISCORD_WEBHOOKS = '';
    const moduleRef = await Test.createTestingModule({ imports: [CoreModule, ChatModule, TimersModule, WebhooksModule] })
      .overrideProvider(AGENT_MODEL)
      .useValue(() => activeModel)
      .overrideProvider(WebhookSender)
      .useValue(fakeWebhook)
      .overrideProvider(CONTROL_CLASSIFIER)
      .useValue(classifier)
      .overrideProvider(APP_CONFIG)
      .useFactory({ factory: configWithExtraction })
      .compile();
    moduleRef.useLogger(new ConsoleLogger());
    app = await moduleRef.init();
    db = app.get(DB);
    inbox = app.get(InboxService);
    await db.transaction(async (tx) => {
      await app.get(OrgRepository).ensureOrg(tx, orgId, 'Org de teste');
      await app.get(OrgRepository).ensurePerson(tx, { id: personId, orgId, displayName: 'Teste' });
    });
    mainAgentId = await seedAgent(
      'tester',
      'Você é o agente de teste.',
      [
        'send',
        'memory_read',
        'memory_search',
        'session_read',
        'memory_write',
        'timer_followup',
        'timer_schedule',
        'timer_list',
        'timer_cancel',
        'webhook_post',
      ],
      { webhook_post: { webhooks: ['anuncios'] } },
    );
    otherAgentId = await seedAgent('tester-two', 'Você é o segundo agente de teste.', ['send']);
  });

  afterAll(async () => {
    const owned = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(inArray(sessions.conversationId, conversations));
    const sessionIds = owned.map((row) => row.id);
    if (sessionIds.length > 0) {
      await db.delete(approvals).where(inArray(approvals.sessionId, sessionIds));
      await db.delete(sessionItems).where(inArray(sessionItems.sessionId, sessionIds));
      await db.delete(sessions).where(inArray(sessions.id, sessionIds));
    }
    await db.delete(outbox).where(eq(outbox.orgId, orgId));
    await db.delete(pendingMemoryWrites).where(eq(pendingMemoryWrites.orgId, orgId));
    await db.delete(runUsage).where(eq(runUsage.orgId, orgId));
    await db.delete(memory).where(eq(memory.orgId, orgId));
    await db.delete(timers).where(eq(timers.orgId, orgId));
    await db.delete(routineAlerts).where(inArray(routineAlerts.routineId, db.select({ id: routines.id }).from(routines).where(eq(routines.orgId, orgId))));
    await db.delete(routines).where(eq(routines.orgId, orgId));
    await db.delete(events).where(eq(events.orgId, orgId));
    for (const agentId of seededAgents) {
      await db.delete(agentActiveVersions).where(eq(agentActiveVersions.agentId, agentId));
      await db.delete(agentVersions).where(eq(agentVersions.agentId, agentId));
      await db.delete(agents).where(eq(agents.id, agentId));
    }
    await db.delete(people).where(eq(people.orgId, orgId));
    await db.delete(orgs).where(eq(orgs.id, orgId));
    await app.close();
  });

  it('turns a message into one outbox row and persists the session', async () => {
    const conversationId = conversation();
    model.enqueue(...replyTurn('olá!'));
    expect(await inbox.enqueue(message(conversationId, `m-${conversationId}`, 'oi'))).toBe('enqueued');
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    const rows = await outboxOf(conversationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.body).toEqual({
      address: 'chan-test',
      text: 'olá!',
      identity: { name: 'tester', avatarUrl: null },
    });
    const [session] = await db.select().from(sessions).where(eq(sessions.conversationId, conversationId));
    const items = await db.select().from(sessionItems).where(eq(sessionItems.sessionId, session?.id ?? sessionIdOf('')));
    expect(items.length).toBeGreaterThanOrEqual(3);
  });

  it('records the run usage priced by the model table', async () => {
    const conversationId = conversation();
    const turnUsage = () =>
      new Usage({
        requests: 1,
        inputTokens: 12_000,
        outputTokens: 300,
        totalTokens: 12_300,
        inputTokensDetails: { cached_tokens: 8_000 },
      });
    model.enqueue(
      { usage: turnUsage(), output: [functionCall('send', { text: 'custo medido' }, { callId: `call-${randomUUID()}` })] },
      { usage: turnUsage(), output: [assistantMessage('ok')] },
    );
    await inbox.enqueue(message(conversationId, `usage-${conversationId}`, 'oi'));
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));

    const [event] = await eventsOf(conversationId);
    const receipts = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
    const modelName = app.get<AppConfig>(APP_CONFIG).modelFast;
    const price = priceOf(modelName);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      agentId: mainAgentId,
      runId: event?.runId,
      originEventId: event?.id,
      model: modelName,
      modelCalls: 2,
      inputTokens: 24_000,
      cachedInputTokens: 16_000,
      outputTokens: 600,
      outcome: 'sent',
      initiatorKind: 'person',
      initiatorId: personId,
    });
    expect(price.ok).toBe(true);
    const expected = price.ok
      ? costOf(price.value, { inputTokens: 24_000, cachedInputTokens: 16_000, outputTokens: 600 })
      : Number.NaN;
    expect(receipts[0]?.costUsd).toBeCloseTo(expected, 8);
  });

  it('records the time from the event to the first reply sent and reports p50 and p95', async () => {
    probe.register();
    const conversationId = conversation();
    model.enqueue(...replyTurn('rápido'));
    await inbox.enqueue(probeMessage(conversationId, `lat-${conversationId}`, 'oi'));
    await waitFor(async () => (await outboxOf(conversationId)).length === 1);
    probe.release('ok');
    await waitFor(async () => {
      const [receipt] = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
      return receipt?.firstReplyMs !== null && receipt?.firstReplyMs !== undefined;
    });
    const [receipt] = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
    expect(receipt?.firstReplyMs).toBeGreaterThan(0);
    expect(receipt?.firstReplyMs).toBeLessThan(20_000);
    const rows = await app.get(RunUsageRepository).latencyByAgent(orgId, new Date(Date.now() - 60_000), 'tester');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.p50Ms).not.toBeNull();
    expect(rows[0]?.p95Ms).not.toBeNull();
  });

  it('ignores a duplicate source id', async () => {
    const conversationId = conversation();
    model.enqueue(...replyTurn('uma vez'));
    expect(await inbox.enqueue(message(conversationId, `dup-${conversationId}`, 'oi'))).toBe('enqueued');
    expect(await inbox.enqueue(message(conversationId, `dup-${conversationId}`, 'oi'))).toBe('duplicate');
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    expect(await eventsOf(conversationId)).toHaveLength(1);
    expect(await outboxOf(conversationId)).toHaveLength(1);
  });

  it('answers a burst of messages in a single run', async () => {
    const conversationId = conversation();
    model.enqueue(...replyTurn('respondo as três'));
    await Promise.all(['a', 'b', 'c'].map((text) => inbox.enqueue(message(conversationId, `${text}-${conversationId}`, text))));
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    const runIds = new Set((await eventsOf(conversationId)).map((event) => event.runId));
    expect(runIds.size).toBe(1);
    expect(await outboxOf(conversationId)).toHaveLength(1);
    const lastInput = JSON.stringify(model.lastCall?.request.input);
    expect(lastInput).toContain('respondo as três');
  });

  const decide = (
    conversationId: ConversationId,
    approvalId: ApprovalId,
    verdict: 'approved' | 'rejected',
    clickId: string,
  ) =>
    inbox.enqueue({
      scope: scopeOf(conversationId),
      source: 'discord',
      sourceId: `interaction:${clickId}`,
      kind: 'approval.decided',
      schemaVersion: 2,
      payload: { approvalId, verdict, decidedBy: 'owner', replyTo: { channel: 'discord', address: 'chan-test' } },
    });

  const sessionOf = async (conversationId: ConversationId) =>
    (await db.select().from(sessions).where(eq(sessions.conversationId, conversationId)))[0];

  it('persists a learned preference and loads it in the next run', async () => {
    const conversationId = conversation();
    model.enqueue(
      [functionCall('memory_write', { path: 'instructions.md', content: 'Responder sempre em inglês.' }, { callId: `call-${randomUUID()}` })],
      ...replyTurn('ok, anotado'),
    );
    await inbox.enqueue(message(conversationId, `pref-${conversationId}`, 'sempre responda em inglês'));
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    expect(await db.select().from(approvals).where(eq(approvals.conversationId, conversationId))).toHaveLength(0);
    expect((await sessionOf(conversationId))?.status).toBe('active');
    const stored = await db.select().from(memory).where(eq(memory.agentId, mainAgentId));
    expect(stored).toEqual([expect.objectContaining({ path: 'instructions.md', content: 'Responder sempre em inglês.' })]);

    model.enqueue(...replyTurn('hello'));
    await inbox.enqueue(message(conversationId, `next-${conversationId}`, 'oi'));
    await waitFor(async () => (await outboxOf(conversationId)).length === 2);
    expect(model.lastCall?.request.systemInstructions).toMatch(/## Preferências\n[\s\S]*Responder sempre em inglês\.$/);
    expect(JSON.stringify(model.lastCall?.request.input)).toContain('Memória carregada no início da run: (vazia)');
    const [session] = await db.select().from(sessions).where(eq(sessions.conversationId, conversationId));
    const items = await db.select().from(sessionItems).where(eq(sessionItems.sessionId, session?.id ?? sessionIdOf('')));
    expect(JSON.stringify(items.map((row) => row.item))).not.toContain('Memória carregada');
  });

  it('fires a follow-up once as a timer.due event that starts a new run', async () => {
    const conversationId = conversation();
    model.enqueue(
      [functionCall('timer_followup', { note: 'perguntar do deploy', in_minutes: 5, at: null }, { callId: `call-${randomUUID()}` })],
      ...replyTurn('combinado, te pergunto em 5 min'),
    );
    await inbox.enqueue(message(conversationId, `fu-${conversationId}`, 'me lembre do deploy em 5 min'));
    await waitFor(async () => (await outboxOf(conversationId)).length === 1);
    const [timer] = await db.select().from(timers).where(eq(timers.conversationId, conversationId));
    expect(timer).toMatchObject({ kind: 'followup', status: 'active' });

    await db.update(timers).set({ dueAt: new Date(Date.now() - 1_000) }).where(eq(timers.conversationId, conversationId));
    model.enqueue(...replyTurn('e o deploy?'));
    const scheduler = app.get(SchedulerService);
    await scheduler.tick(new Date());
    await scheduler.tick(new Date());
    await waitFor(async () => (await outboxOf(conversationId)).length === 2);

    const timerEvents = (await eventsOf(conversationId)).filter((event) => event.kind === 'timer.due');
    expect(timerEvents).toHaveLength(1);
    const [fired] = await db.select().from(timers).where(eq(timers.conversationId, conversationId));
    expect(fired?.status).toBe('done');
    const replies = (await outboxOf(conversationId)).map((row) => (row.body as { text: string }).text);
    expect(replies).toContain('e o deploy?');
  });

  it('defers a webhook post, holds other events, resumes once on approval and ignores replays', async () => {
    const conversationId = conversation();
    model.enqueue([
      functionCall('webhook_post', { webhook: 'anuncios', content: 'Deploy feito ✅' }, { callId: `call-${randomUUID()}` }),
    ]);
    await inbox.enqueue(message(conversationId, `wh-${conversationId}`, 'anuncie o deploy'));
    await waitFor(async () => (await sessionOf(conversationId))?.status === 'awaiting_approval');
    const [pending] = await db.select().from(approvals).where(eq(approvals.conversationId, conversationId));
    expect(pending).toMatchObject({ toolName: 'webhook_post', status: 'pending' });
    const requests = (await outboxOf(conversationId)).filter((row) => row.kind === 'approval_request');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.body).toMatchObject({ approvalId: pending?.id, address: 'chan-test' });

    await inbox.enqueue(message(conversationId, `wait-${conversationId}`, 'e aí?'));
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect((await eventsOf(conversationId)).find((event) => event.sourceId === `wait-${conversationId}`)?.status).toBe('pending');

    model.enqueue(...replyTurn('postado no anuncios'), ...replyTurn('tudo certo por aqui'));
    await decide(conversationId, pending?.id ?? approvalIdOf(''), 'approved', `ok-${conversationId}`);
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    await waitFor(() => Promise.resolve(posted.some((post) => post.text === 'Deploy feito ✅')));
    expect((await sessionOf(conversationId))?.status).toBe('active');
    const [approved] = await db.select().from(approvals).where(eq(approvals.conversationId, conversationId));
    expect(approved?.status).toBe('approved');

    await decide(conversationId, pending?.id ?? approvalIdOf(''), 'approved', `replay-${conversationId}`);
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    expect(posted.filter((post) => post.text === 'Deploy feito ✅')).toHaveLength(1);
  });

  it('tells the model a rejected action was refused and does not execute it', async () => {
    const conversationId = conversation();
    model.enqueue([
      functionCall('webhook_post', { webhook: 'anuncios', content: 'NÃO POSTAR' }, { callId: `call-${randomUUID()}` }),
    ]);
    await inbox.enqueue(message(conversationId, `rj-${conversationId}`, 'anuncie algo'));
    await waitFor(async () => (await sessionOf(conversationId))?.status === 'awaiting_approval');
    const [pending] = await db.select().from(approvals).where(eq(approvals.conversationId, conversationId));
    model.enqueue(...replyTurn('ok, não postei'));
    await decide(conversationId, pending?.id ?? approvalIdOf(''), 'rejected', `no-${conversationId}`);
    await waitFor(async () => (await sessionOf(conversationId))?.status === 'active');
    await waitFor(async () => (await outboxOf(conversationId)).some((row) => (row.body as { text: string }).text === 'ok, não postei'));
    expect(posted.some((post) => post.text === 'NÃO POSTAR')).toBe(false);
    expect(JSON.stringify(model.lastCall?.request.input)).toContain('rejeitou');
  });

  it('retries a resumed run that crashed and executes the approved action exactly once', async () => {
    const conversationId = conversation();
    model.enqueue([
      functionCall('webhook_post', { webhook: 'anuncios', content: 'post resiliente' }, { callId: `call-${randomUUID()}` }),
    ]);
    await inbox.enqueue(message(conversationId, `rs-${conversationId}`, 'anuncie'));
    await waitFor(async () => (await sessionOf(conversationId))?.status === 'awaiting_approval');
    const [pending] = await db.select().from(approvals).where(eq(approvals.conversationId, conversationId));

    model.enqueue(modelError(new Error('connection reset')), ...replyTurn('postado depois do retry'));
    await decide(conversationId, pending?.id ?? approvalIdOf(''), 'approved', `rs-ok-${conversationId}`);
    await waitFor(async () => (await sessionOf(conversationId))?.status === 'active', 30_000);
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    await waitFor(() => Promise.resolve(posted.some((post) => post.text === 'post resiliente')));
    expect(posted.filter((post) => post.text === 'post resiliente')).toHaveLength(1);
    const decided = (await eventsOf(conversationId)).find((event) => event.kind === 'approval.decided');
    expect(decided?.attempts).toBe(2);
  });

  it('recovers events orphaned by a dead worker and answers once', async () => {
    const conversationId = conversation();
    await db.insert(events).values({
      id: eventIdOf(randomUUID()),
      orgId,
      agentId: mainAgentId,
      conversationId,
      personId,
      source: 'discord',
      sourceId: `orphan-${conversationId}`,
      kind: 'message.received',
      payload: { channelId: 'chan-test', text: 'oi de novo', replyChannel: 'discord' },
      status: 'processing',
      attempts: 1,
      runId: runIdOf(randomUUID()),
      classifiedAt: new Date(),
      controlIntent: 'none',
    });
    model.enqueue(...replyTurn('voltei'));
    await app.get(SweepService).sweep(new Date());
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    const [event] = await eventsOf(conversationId);
    expect(event?.attempts).toBe(2);
    expect(await outboxOf(conversationId)).toHaveLength(1);
  });

  it('keeps session and memory separate for two agents in the same channel', async () => {
    const conversationId = conversation();
    model.enqueue(
      [
        functionCall(
          'memory_write',
          { path: 'notes/segredo.md', content: noted('só o tester sabe') },
          { callId: `call-${randomUUID()}` },
        ),
      ],
      ...replyTurn('anotei'),
    );
    await inbox.enqueue(message(conversationId, `a1-${conversationId}`, 'anota um segredo'));
    await waitFor(async () => (await outboxOf(conversationId)).length === 1);

    model.enqueue(...replyTurn('não sei de nada'));
    await inbox.enqueue(message(conversationId, `b1-${conversationId}`, 'o que você sabe?', otherAgentId));
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));

    const openSessions = await db
      .select()
      .from(sessions)
      .where(eq(sessions.conversationId, conversationId));
    expect(new Set(openSessions.map((row) => row.agentId)).size).toBe(2);

    const mine = await db.select().from(memory).where(eq(memory.agentId, mainAgentId));
    const theirs = await db.select().from(memory).where(eq(memory.agentId, otherAgentId));
    expect(mine.map((row) => row.path)).toContain('notes/segredo.md');
    expect(theirs).toHaveLength(0);
    expect(JSON.stringify(model.lastCall?.request.input)).not.toContain('só o tester sabe');
  });

  it('holds only the conversation that waits for an approval', async () => {
    const waiting = conversation();
    const free = conversation();
    model.enqueue([
      functionCall('webhook_post', { webhook: 'anuncios', content: 'trava' }, { callId: `call-${randomUUID()}` }),
    ]);
    await inbox.enqueue(message(waiting, `hold-${waiting}`, 'anuncie'));
    await waitFor(async () => (await sessionOf(waiting))?.status === 'awaiting_approval');

    model.enqueue(...replyTurn('sigo livre'));
    await inbox.enqueue(message(free, `free-${free}`, 'e aqui?'));
    await waitFor(async () => (await outboxOf(free)).length === 1);
    expect((await sessionOf(waiting))?.status).toBe('awaiting_approval');

    const [pending] = await db.select().from(approvals).where(eq(approvals.conversationId, waiting));
    model.enqueue(...replyTurn('postado'));
    await decide(waiting, pending?.id ?? approvalIdOf(''), 'approved', `hold-ok-${waiting}`);
    await waitFor(async () => (await sessionOf(waiting))?.status === 'active');
  });

  const pricedTurn = (outputTokens: number, output: AgentOutputItem[]) => ({
    usage: new Usage({ requests: 1, inputTokens: 0, outputTokens, totalTokens: outputTokens }),
    output,
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 1_500));
  const textsOf = async (conversationId: ConversationId) =>
    (await outboxOf(conversationId)).map((row) => (row.body as { text: string }).text);

  it('pauses a response after two automatic releases and waits for continue', async () => {
    const conversationId = conversation();
    const sendCall = (text: string) => [functionCall('send', { text }, { callId: `call-${randomUUID()}` })];
    model.enqueue(
      pricedTurn(24_000, sendCall('parte um')),
      pricedTurn(24_000, sendCall('parte dois')),
      pricedTurn(24_000, sendCall('parte três')),
    );
    await inbox.enqueue(message(conversationId, `budget-${conversationId}`, 'faça o trabalho longo'));
    await waitFor(async () => (await sessionOf(conversationId))?.status === 'paused');

    const paused = await sessionOf(conversationId);
    expect(paused?.pauseReason).toBe('response');
    const texts = await textsOf(conversationId);
    expect(texts).toEqual(expect.arrayContaining(['parte um', 'parte dois', 'parte três']));
    expect(texts.filter((text) => text.includes('Sigo sozinho'))).toHaveLength(2);
    expect(texts.filter((text) => text.includes('Mande "continue"'))).toHaveLength(1);
    const [receipt] = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
    expect(receipt?.outcome).toBe('paused');
    expect(receipt?.modelCalls).toBe(3);
    expect(receipt?.cuts).toEqual([
      { kind: 'responseBudget', detail: 'liberação automática 1' },
      { kind: 'responseBudget', detail: 'liberação automática 2' },
      { kind: 'responseBudget', detail: 'pausa' },
    ]);
    expect(receipt?.initiatorKind).toBe('person');

    const callsWhilePaused = model.calls.length;
    await inbox.enqueue(message(conversationId, `budget-wait-${conversationId}`, 'ainda aí?'));
    await settle();
    expect(model.calls.length).toBe(callsWhilePaused);
    expect((await eventsOf(conversationId)).filter((event) => event.status === 'pending')).toHaveLength(1);

    model.enqueue(...replyTurn('retomei de onde parei'));
    await inbox.enqueue(message(conversationId, `budget-go-${conversationId}`, 'continue'));
    await waitFor(async () => (await textsOf(conversationId)).includes('retomei de onde parei'));
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));

    expect(await sessionOf(conversationId)).toMatchObject({ status: 'active', pauseReason: null });
    const resumedInput = JSON.stringify(model.lastCall?.request.input);
    expect(resumedInput).toContain('Run pausada (');
    expect(resumedInput).toContain('ainda aí?');
    expect(resumedInput).toContain('continue');
  });

  it('warns on a repeated tool call and cuts the run on the fifth repeat', async () => {
    const conversationId = conversation();
    const listCall = () => [functionCall('memory_search', { query: '' }, { callId: `call-${randomUUID()}` })];
    const callsBefore = model.calls.length;
    model.enqueue(listCall(), listCall(), listCall(), listCall(), listCall());
    await inbox.enqueue(message(conversationId, `loop-${conversationId}`, 'liste a memória até achar algo'));
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));

    const runCalls = model.calls.slice(callsBefore);
    expect(runCalls).toHaveLength(5);
    expect(JSON.stringify(runCalls[3]?.request.input)).toContain('Aviso do sistema');
    expect(JSON.stringify(runCalls[2]?.request.input)).not.toContain('Aviso do sistema');
    const texts = await textsOf(conversationId);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('`memory_search` se repetiu 5 vezes');
    const [receipt] = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
    expect(receipt?.outcome).toBe('stopped');
    expect(receipt?.cuts).toEqual([{ kind: 'repeatedCall', detail: 'memory_search' }]);
    expect((await sessionOf(conversationId))?.status).toBe('active');
    const [session] = await db.select().from(sessions).where(eq(sessions.conversationId, conversationId));
    const items = await db.select().from(sessionItems).where(eq(sessionItems.sessionId, session?.id ?? sessionIdOf('')));
    expect(JSON.stringify(items.map((row) => row.item))).toContain('Run parada pela trava anti-loop');
  });

  it('compacts a session above the limit into a summary item without deleting anything, and saves the facts', async () => {
    const conversationId = conversation();
    const sessionId = sessionIdOf(randomUUID());
    await db.insert(sessions).values({ id: sessionId, orgId, agentId: mainAgentId, conversationId, status: 'active' });
    const filler = 'histórico antigo '.repeat(250);
    await db.insert(sessionItems).values(
      Array.from({ length: 30 }, (_, index) => ({
        sessionId,
        seq: index + 1,
        item: { role: 'user', content: index === 2 ? 'prefiro menos crypto no digest' : `${filler}${String(index)}` },
      })),
    );
    model.enqueue(...replyTurn('anotado'));
    model.enqueue([
      assistantMessage(
        JSON.stringify({
          summary: '- Preferências e fatos: menos crypto no digest [3]',
          facts: [{ rule: 'A pessoa prefere menos crypto no digest.', evidence: [3], confirmed: true }],
        }),
      ),
    ]);
    await inbox.enqueue(message(conversationId, `cp-${conversationId}`, 'oi de novo'));
    await waitFor(async () => {
      const rows = await db.select().from(sessionItems).where(eq(sessionItems.sessionId, sessionId));
      return rows.some((row) => row.kind === 'summary');
    });
    const rows = await db.select().from(sessionItems).where(eq(sessionItems.sessionId, sessionId));
    const summary = rows.find((row) => row.kind === 'summary');
    expect(rows.filter((row) => row.kind === 'item').length).toBeGreaterThanOrEqual(32);
    expect(rows.some((row) => row.seq === 1)).toBe(true);
    expect(summary?.coversThroughSeq).toBeGreaterThan(3);
    expect(JSON.stringify(summary?.item)).toContain('Origem: itens 1–');
    const [facts] = await db
      .select()
      .from(memory)
      .where(and(eq(memory.agentId, mainAgentId), eq(memory.scope, 'agent'), eq(memory.path, 'notes/fatos.md')));
    expect(facts?.content).toContain('A pessoa prefere menos crypto no digest. Evidência: itens 3. Status: confirmado.');
    expect(facts?.sources).toEqual([{ sessionId, seq: 3 }]);
    const compactions = (await eventsOf(conversationId)).filter((event) => event.kind === 'session.compact');
    expect(compactions.map((event) => event.status)).toEqual(['done']);
    const receipts = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
    expect(receipts.map((receipt) => receipt.initiatorKind).sort()).toEqual(['person', 'system']);

    const callsBefore = model.calls.length;
    model.enqueue(...replyTurn('continuo'));
    await inbox.enqueue(message(conversationId, `cp2-${conversationId}`, 'e agora?'));
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done') && model.calls.length > callsBefore);
    const nextInput = JSON.stringify(model.calls[callsBefore]?.request.input);
    expect(nextInput).toContain('Resumo da sessão até aqui');
    expect(nextInput).not.toContain(`${filler}0`);
    await db
      .delete(memory)
      .where(and(eq(memory.agentId, mainAgentId), eq(memory.scope, 'agent'), inArray(memory.path, ['notes/fatos.md', 'notes/index.md'])));
  });

  it('answers the person first when a chore is pending in the same batch, then runs the chore', async () => {
    const conversationId = conversation();
    const repository = app.get(InboxRepository);
    model.enqueue(...replyTurn('primeiro a pessoa'));
    await repository.insertClassified(db, message(conversationId, `chore-${conversationId}`, 'oi'), eventIdOf(randomUUID()), 'none');
    await repository.insert(
      {
        scope: { ...scopeOf(conversationId), personId: null },
        source: 'system',
        sourceId: `compact:${conversationId}:1`,
        kind: 'session.compact',
        schemaVersion: 2,
        payload: { sessionId: conversationId, lastSeq: 1 },
      },
      eventIdOf(randomUUID()),
    );
    await app.get(TriggerService).triggerRun({ agentId: mainAgentId, conversationId }, RUN_PRIORITY.person);
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'), 15_000);
    expect(await textsOf(conversationId)).toEqual(['primeiro a pessoa']);
    const receipts = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
    expect(receipts.map((receipt) => receipt.initiatorKind).sort()).toEqual(['person', 'system']);
  });

  it('extracts a lasting preference from a person message after the run and loads it as a preference in the next one', async () => {
    const conversationId = conversation();
    const scopeFilter = and(eq(memory.agentId, mainAgentId), eq(memory.scope, 'person'), eq(memory.personId, personId));
    await db.delete(memory).where(scopeFilter);
    extraction.on = true;
    try {
      model.enqueue(...replyTurn('combinado'));
      model.enqueue([
        assistantMessage(
          JSON.stringify({
            instructions: [{ rule: 'Responda sempre em inglês', replaces: null, message: 1 }],
            notes: [{ topic: 'futebol', rule: 'Torce para o Bahia', replaces: null, message: 1 }],
          }),
        ),
      ]);
      await inbox.enqueue(message(conversationId, `ex-${conversationId}`, 'a partir de agora responda em inglês; e eu torço pro Bahia'));
      await waitFor(async () => {
        const rows = await eventsOf(conversationId);
        return rows.some((event) => event.kind === 'memory.extract') && rows.every((event) => event.status === 'done');
      });
      const stored = new Map((await db.select().from(memory).where(scopeFilter)).map((row) => [row.path, row.content]));
      expect(stored.get('instructions.md')).toBe('- Responda sempre em inglês.');
      expect(stored.get('notes/futebol.md')).toMatch(/^Torce para o Bahia\.\nEvidência: mensagem de \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}\.\nStatus: confirmado$/);
      expect(stored.get('notes/index.md')).toBe('- notes/futebol.md: Torce para o Bahia.');
      expect(await db.select().from(approvals).where(eq(approvals.conversationId, conversationId))).toHaveLength(0);
      const receipts = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
      expect(receipts.map((receipt) => receipt.initiatorKind).sort()).toEqual(['person', 'system']);
      expect(JSON.stringify(model.lastCall?.request.input)).toContain('[1] ');

      model.enqueue(...replyTurn('hello'));
      model.enqueue([assistantMessage(JSON.stringify({ instructions: [], notes: [] }))]);
      await inbox.enqueue(message(conversationId, `ex2-${conversationId}`, 'oi'));
      await waitFor(async () => (await eventsOf(conversationId)).filter((event) => event.kind === 'memory.extract').length === 2
        && (await eventsOf(conversationId)).every((event) => event.status === 'done'));
      const personRun = model.calls.findLast((call) => call.request.systemInstructions?.includes('## Preferências') === true);
      expect(personRun?.request.systemInstructions).toMatch(/## Preferências\n[\s\S]*- Responda sempre em inglês\.$/);
      expect(new Map((await db.select().from(memory).where(scopeFilter)).map((row) => [row.path, row.content])).get('instructions.md')).toBe(
        '- Responda sempre em inglês.',
      );
    } finally {
      extraction.on = false;
      await db.delete(memory).where(scopeFilter);
    }
  });

  it('resumes a crashed run from the checkpoint of its read-only turns without resending the input or redoing the reads', async () => {
    const conversationId = conversation();
    const path = `notes/checkpoint-${conversationId.slice(0, 8)}.md`;
    await app.get(MemoryRepository).writeGuarded(
      db,
      { kind: 'person', orgId, agentId: mainAgentId, personId },
      { path, content: 'conteúdo lido uma vez', expected: { kind: 'absent' } },
      randomUUID,
    );
    const callsBefore = model.calls.length;
    model.enqueue(
      [functionCall('memory_read', { path }, { callId: `call-${randomUUID()}` })],
      modelError(new Error('worker morreu')),
      ...replyTurn('respondo depois do checkpoint'),
    );
    await inbox.enqueue(message(conversationId, `ck-${conversationId}`, 'leia a nota do checkpoint'));
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'), 30_000);

    const [session] = await db.select().from(sessions).where(eq(sessions.conversationId, conversationId));
    const items = await db
      .select()
      .from(sessionItems)
      .where(eq(sessionItems.sessionId, session?.id ?? sessionIdOf(randomUUID())))
      .orderBy(sessionItems.seq);
    const asText = items.map((row) => JSON.stringify(row.item));
    expect(asText.filter((text) => text.includes('leia a nota do checkpoint'))).toHaveLength(1);
    expect(asText.filter((text) => text.includes('conteúdo lido uma vez'))).toHaveLength(1);
    const checkpointed = items.filter((row) => row.checkpoint !== null);
    expect(checkpointed.length).toBeGreaterThanOrEqual(3);
    expect(checkpointed[0]?.checkpoint).toMatchObject({ format: 1, turn: 1 });
    expect(items.filter((row) => row.checkpoint === null).length).toBeGreaterThan(0);

    const retryCall = JSON.stringify(model.calls[callsBefore + 2]?.request.input);
    expect(retryCall.split('leia a nota do checkpoint').length - 1).toBe(1);
    expect(retryCall).toContain('conteúdo lido uma vez');
    const readCallIds = model.calls
      .slice(callsBefore)
      .flatMap((call) => (typeof call.request.input === 'string' ? [] : call.request.input))
      .flatMap((item) => ('type' in item && item.type === 'function_call' && item.name === 'memory_read' ? [item.callId] : []));
    expect(new Set(readCallIds).size).toBe(1);
    expect(await outboxOf(conversationId)).toHaveLength(1);
  });

  it('searches notes and the session with Postgres full-text and rereads an old item by position', async () => {
    const conversationId = conversation();
    const sessionId = sessionIdOf(randomUUID());
    const path = `notes/busca-${conversationId.slice(0, 8)}.md`;
    await db.insert(sessions).values({ id: sessionId, orgId, agentId: mainAgentId, conversationId, status: 'active' });
    await db.insert(sessionItems).values([
      { sessionId, seq: 1, item: { role: 'user', content: 'o servidor zeppelin caiu ontem' } },
      { sessionId, seq: 2, item: { role: 'assistant', content: [{ type: 'output_text', text: 'anotado' }] } },
    ]);
    await app.get(MemoryRepository).writeGuarded(
      db,
      { kind: 'agent', orgId, agentId: mainAgentId },
      { path, content: '# Zeppelin\nservidor de build zeppelin', expected: { kind: 'absent' } },
      randomUUID,
    );
    const callsBefore = model.calls.length;
    model.enqueue(
      [functionCall('memory_search', { query: 'zeppelin' }, { callId: `call-${randomUUID()}` })],
      [functionCall('session_read', { from_seq: 1, to_seq: 1 }, { callId: `call-${randomUUID()}` })],
      [assistantMessage('ok')],
    );
    try {
      await inbox.enqueue(message(conversationId, `sr-${conversationId}`, 'o que houve com o zeppelin?'));
      await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
      const afterSearch = JSON.stringify(model.calls[callsBefore + 1]?.request.input);
      expect(afterSearch).toContain(`memória agent · ${path} · \\"Zeppelin\\"`);
      expect(afterSearch).toContain('sessão · item 1');
      const afterRead = JSON.stringify(model.calls[callsBefore + 2]?.request.input);
      expect(afterRead).toContain('[1] user: o servidor zeppelin caiu ontem');
    } finally {
      await db.delete(memory).where(eq(memory.path, path));
    }
  });

  it('cuts a tool result above 40 KB in the window, keeps it whole in the session and says where to read the rest', async () => {
    const conversationId = conversation();
    const noteId = randomUUID();
    await db.insert(memory).values({
      id: noteId,
      orgId,
      scope: 'agent',
      agentId: mainAgentId,
      personId: null,
      path: 'notes/grande.md',
      content: 'linha de log\n'.repeat(5_000),
    });
    try {
      const callsBefore = model.calls.length;
      model.enqueue(
        [functionCall('memory_read', { path: 'notes/grande.md' }, { callId: `call-${randomUUID()}` })],
        [assistantMessage('li o começo')],
      );
      await inbox.enqueue(message(conversationId, `big-${conversationId}`, 'leia notes/grande.md'));
      await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));

      const secondCall = JSON.stringify(model.calls[callsBefore + 1]?.request.input);
      expect(secondCall).toContain('Resultado cortado na janela: ');
      expect(secondCall).toContain('de 65000 bytes');
      expect(secondCall).toContain('use session_read com call_id=');
      expect(secondCall.length).toBeLessThan(50 * 1024);
      const [session] = await db.select().from(sessions).where(eq(sessions.conversationId, conversationId));
      const stored = await db.select().from(sessionItems).where(eq(sessionItems.sessionId, session?.id ?? sessionIdOf(randomUUID())));
      const result = stored.map((row) => row.item as { type?: string; output?: unknown }).find((item) => item.type === 'function_call_result');
      expect(JSON.stringify(result?.output)).toContain('linha de log\\n'.repeat(4_999));
      const [receipt] = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
      expect(receipt?.cuts).toEqual([{ kind: 'toolOutput', detail: '1 resultado(s) acima de 40 KB' }]);
      expect(receipt?.outcome).toBe('silent');
    } finally {
      await db.delete(memory).where(eq(memory.id, noteId));
    }
  });

  it('raises a queued routine run to person priority when a person writes', async () => {
    const conversationId = conversation();
    const key = { agentId: mainAgentId, conversationId };
    const runs = app.get<Queue>(getQueueToken(RUNS_QUEUE));
    await app.get(TriggerService).triggerRun(key, RUN_PRIORITY.routine);
    expect((await runs.getJob(runJobId(key)))?.priority).toBe(RUN_PRIORITY.routine);

    model.enqueue(...replyTurn('pessoa na frente'));
    await inbox.enqueue(message(conversationId, `prio-${conversationId}`, 'oi'));
    await waitFor(async () => (await runs.getJob(runJobId(key)))?.priority === RUN_PRIORITY.person);
    await waitFor(async () => (await outboxOf(conversationId)).length === 1);
  });

  const spendMonthlyBudget = async (agentId: AgentId): Promise<string> => {
    const id = randomUUID();
    await db.insert(runUsage).values({
      id,
      runId: runIdOf(randomUUID()),
      orgId,
      agentId,
      agentVersionId: agentVersionIdOf(randomUUID()),
      conversationId: conversationIdOf(randomUUID()),
      originEventId: null,
      model: 'gpt-6-luna',
      modelCalls: 1,
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      durationMs: 0,
      costUsd: 10,
      outcome: 'sent',
      initiatorKind: 'system',
    });
    return id;
  };

  it('applies an approved action once and pauses the resumed run when the monthly budget ran out meanwhile', async () => {
    const conversationId = conversation();
    model.enqueue([
      functionCall('webhook_post', { webhook: 'anuncios', content: 'Pausa depois da aprovação' }, { callId: `call-${randomUUID()}` }),
    ]);
    await inbox.enqueue(message(conversationId, `resume-budget-${conversationId}`, 'anuncie'));
    await waitFor(async () => (await sessionOf(conversationId))?.status === 'awaiting_approval');
    const [pending] = await db.select().from(approvals).where(eq(approvals.conversationId, conversationId));
    const spentId = await spendMonthlyBudget(mainAgentId);
    try {
      await decide(conversationId, pending?.id ?? approvalIdOf(''), 'approved', `resume-budget-ok-${conversationId}`);
      await waitFor(async () => (await sessionOf(conversationId))?.status === 'paused');
      expect(await sessionOf(conversationId)).toMatchObject({ pauseReason: 'monthly', pendingState: null });
      await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
      await waitFor(() => Promise.resolve(posted.some((post) => post.text === 'Pausa depois da aprovação')));
      expect(posted.filter((post) => post.text === 'Pausa depois da aprovação')).toHaveLength(1);
      const receipts = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
      expect(receipts.map((receipt) => receipt.outcome).sort()).toEqual(['deferred', 'paused']);
    } finally {
      await db.delete(runUsage).where(eq(runUsage.id, spentId));
    }
  });

  it('drops repeated sends when a loop of identical send calls is cut', async () => {
    const conversationId = conversation();
    const echo = () => [functionCall('send', { text: 'eco' }, { callId: `call-${randomUUID()}` })];
    model.enqueue(echo(), echo(), echo(), echo(), echo());
    await inbox.enqueue(message(conversationId, `echo-${conversationId}`, 'repita'));
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    const texts = await textsOf(conversationId);
    expect(texts.filter((text) => text === 'eco')).toHaveLength(1);
    expect(texts.some((text) => text.includes('`send` se repetiu 5 vezes'))).toBe(true);
  });

  it('tells the channel when the run released by continue fails, and stays paused', async () => {
    const conversationId = conversation();
    const spentId = await spendMonthlyBudget(otherAgentId);
    try {
      await inbox.enqueue(message(conversationId, `fail-${conversationId}`, 'oi', otherAgentId));
      await waitFor(async () => (await db.select().from(sessions).where(eq(sessions.conversationId, conversationId)))[0]?.status === 'paused');

      model.enqueue({ type: 'error', error: new UserError('modelo mal configurado') });
      await inbox.enqueue(message(conversationId, `fail-go-${conversationId}`, 'continue', otherAgentId));
      await waitFor(async () => (await textsOf(conversationId)).some((text) => text.includes('Não consegui retomar')));

      const [session] = await db.select().from(sessions).where(eq(sessions.conversationId, conversationId));
      expect(session?.status).toBe('paused');
      const released = (await eventsOf(conversationId)).find((event) => event.sourceId === `fail-go-${conversationId}`);
      expect(released?.status).toBe('failed');
    } finally {
      await db.delete(runUsage).where(eq(runUsage.id, spentId));
    }
  });

  it('runs a person event ahead of a routine trigger waiting in the queue', async () => {
    const runs = app.get<Queue>(getQueueToken(RUNS_QUEUE));
    const routineKey = { agentId: otherAgentId, conversationId: conversation() };
    const personConversation = conversation();
    const personKey = { agentId: mainAgentId, conversationId: personConversation };
    await runs.pause();
    try {
      await app.get(TriggerService).triggerRun(routineKey, RUN_PRIORITY.routine);
      model.enqueue(...replyTurn('a pessoa vem primeiro'));
      await inbox.enqueue(message(personConversation, `order-${personConversation}`, 'oi'));
      const prioritizedIds = async () => (await runs.getJobs(['prioritized'], 0, -1, true)).map((job) => job.id);
      await waitFor(async () => {
        const ids = await prioritizedIds();
        return ids.includes(runJobId(routineKey)) && ids.includes(runJobId(personKey));
      });
      const ids = await prioritizedIds();
      expect(ids.indexOf(runJobId(personKey))).toBeLessThan(ids.indexOf(runJobId(routineKey)));
    } finally {
      await runs.resume();
    }
    await waitFor(async () => (await outboxOf(personConversation)).length === 1);
  });

  it('runs a routine imported from its file with its message, memory access and initiator', async () => {
    const slug = `rotina-${randomUUID().slice(0, 8)}`;
    const raw = [
      '---',
      `slug: ${slug}`,
      'agent: tester',
      'schedule: FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0',
      'reply_to: discord:chan-routine',
      'memory:',
      '  person: read_only',
      'allowed_tools: [send, memory_write]',
      '---',
      '',
      'Revise as notas e avise só se houver pendência.',
      '',
    ].join('\n');
    const importer = app.get(RoutineImportService);
    expect(await importer.importFile(raw, orgId, personId, new Date())).toMatchObject({ ok: true, value: { outcome: 'created' } });
    expect(await importer.importFile(raw, orgId, personId, new Date())).toMatchObject({ ok: true, value: { outcome: 'unchanged' } });
    const routine = await app.get(RoutineRepository).findBySlug(orgId, slug);
    const conversationId = routine?.conversationId ?? conversationIdOf('');
    conversations.push(conversationId);
    const [timer] = await db.select().from(timers).where(eq(timers.routineId, routine?.id ?? routineIdOf('')));
    expect(timer).toMatchObject({ kind: 'schedule', status: 'active', personId });

    const callsBefore = model.calls.length;
    model.enqueue(
      [functionCall('memory_write', { path: 'notes/rotina.md', content: noted('tentativa') }, { callId: `call-${randomUUID()}` })],
      ...replyTurn('nada pendente hoje'),
    );
    await db.update(timers).set({ dueAt: new Date(Date.now() - 1_000) }).where(eq(timers.id, timer?.id ?? timerIdOf('')));
    await app.get(SchedulerService).tick(new Date());
    await waitFor(async () => (await outboxOf(conversationId)).length === 1);
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));

    const runInput = JSON.stringify(model.calls.slice(callsBefore).map((call) => call.request.input));
    expect(runInput).toContain('Revise as notas e avise só se houver pendência.');
    expect(runInput).toContain('não permite gravar na memória do escopo person');
    expect(await db.select().from(memory).where(eq(memory.path, 'notes/rotina.md'))).toHaveLength(0);
    expect((await outboxOf(conversationId))[0]?.body).toMatchObject({ address: 'chan-routine', text: 'nada pendente hoje' });
    const [receipt] = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
    expect(receipt).toMatchObject({ initiatorKind: 'routine', initiatorId: routine?.id, routineId: routine?.id, outcome: 'sent' });
    expect(receipt?.occurrenceDueAt).not.toBeNull();
    const [advanced] = await db.select().from(timers).where(eq(timers.id, timer?.id ?? timerIdOf('')));
    expect(advanced?.status).toBe('active');
    expect(advanced?.dueAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('uses the timezone of the person profile in event headers and routine schedules', async () => {
    const profileId = randomUUID();
    await db.insert(memory).values({
      id: profileId,
      orgId,
      scope: 'person',
      agentId: mainAgentId,
      personId,
      path: 'profile.md',
      content: '---\ntimezone: Asia/Tokyo\n---\n',
    });
    try {
      const conversationId = conversation();
      model.enqueue(...replyTurn('konnichiwa'));
      await inbox.enqueue(message(conversationId, `tz-${conversationId}`, 'que horas são?'));
      await waitFor(async () => (await outboxOf(conversationId)).length === 1);
      expect(JSON.stringify(model.lastCall?.request.input)).toContain('Asia/Tokyo');

      const slug = `tz-${randomUUID().slice(0, 8)}`;
      const raw = ['---', `slug: ${slug}`, 'agent: tester', 'schedule: FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0', 'reply_to: discord:chan-tz', 'status: disabled', '---', '', 'bom dia', ''].join('\n');
      expect((await app.get(RoutineImportService).importFile(raw, orgId, personId, new Date('2026-11-21T12:00:00Z'))).ok).toBe(true);
      const routine = await app.get(RoutineRepository).findBySlug(orgId, slug);
      const [timer] = await db.select().from(timers).where(eq(timers.routineId, routine?.id ?? routineIdOf('')));
      expect(timer?.dueAt.toISOString()).toBe('2026-11-21T23:00:00.000Z');
    } finally {
      await db.delete(memory).where(eq(memory.id, profileId));
    }
  });

  const importRoutine = async (lines: ReadonlyArray<string>, message = 'Faça a checagem do dia.') => {
    const slug = `r-${randomUUID().slice(0, 8)}`;
    const raw = ['---', `slug: ${slug}`, 'agent: tester', 'schedule: FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0', ...lines, '---', '', message, ''].join('\n');
    const imported = await app.get(RoutineImportService).importFile(raw, orgId, personId, new Date());
    expect(imported.ok).toBe(true);
    const routine = await app.get(RoutineRepository).findBySlug(orgId, slug);
    if (routine === null) {
      throw new Error('routine not imported');
    }
    conversations.push(routine.conversationId);
    return routine;
  };

  const fireRoutine = async (routineId: RoutineId) => {
    await db.update(timers).set({ dueAt: new Date(Date.now() - 1_000) }).where(eq(timers.routineId, routineId));
    await app.get(SchedulerService).tick(new Date());
  };

  it('runs a dreaming pass in its own conversation that fixes a note from the transcript and links a wiki page', async () => {
    const routine = await importRoutine(
      ['event: memory.dream', 'reply_to: discord:chan-dream', 'budget_usd: 0.2', 'memory:', '  org: read_only', '  agent: read_write', '  person: none', 'allowed_tools:', '  - memory_write'],
      'Faça a passada de dreaming.',
    );
    expect(routine.eventKind).toBe('memory.dream');
    expect(routine.conversationId).toBe(dreamConversationOf(mainAgentId));
    const talk = conversation();
    const sessionId = sessionIdOf(randomUUID());
    await db.insert(sessions).values({ id: sessionId, orgId, agentId: mainAgentId, conversationId: talk, status: 'active' });
    await db.insert(sessionItems).values([
      { sessionId, seq: 1, item: { role: 'user', content: 'o deploy de sexta foi movido para quinta às 16h' } },
    ]);
    const agentScope = { kind: 'agent', orgId, agentId: mainAgentId } as const;
    await app.get(MemoryRepository).writeGuarded(
      db,
      agentScope,
      { path: 'notes/deploy.md', content: 'Deploy toda sexta às 18h.', expected: { kind: 'absent' } },
      randomUUID,
    );
    await app.get(MemoryRepository).writeGuarded(
      db,
      agentScope,
      { path: 'notes/plantao.md', content: 'Plantão de quinta é da Ana.', expected: { kind: 'absent' } },
      randomUUID,
    );
    const corrected = 'Deploy às quintas, 16h.\nEvidência: sessão de outra conversa, item 1.\nStatus: confirmado.';
    const page = '---\ntitle: Quinta de deploy\nsources: [notes/deploy.md, notes/plantao.md]\n---\nO deploy é na quinta às 16h e o plantão de quinta é da Ana. Ver [[index]].';
    const callsBefore = model.calls.length;
    model.enqueue(
      [functionCall('memory_search', { query: 'deploy' }, { callId: `call-${randomUUID()}` })],
      [functionCall('session_read', { from_seq: 1, to_seq: 1, session_id: sessionId }, { callId: `call-${randomUUID()}` })],
      [
        functionCall('memory_write', { path: 'notes/deploy.md', content: corrected }, { callId: `call-${randomUUID()}` }),
        functionCall('memory_write', { path: 'wiki/quinta.md', content: page }, { callId: `call-${randomUUID()}` }),
        functionCall('memory_write', { path: 'wiki/index.md', content: '- [[quinta]]: deploy e plantão de quinta' }, { callId: `call-${randomUUID()}` }),
      ],
      [assistantMessage('passada feita')],
    );
    try {
      await fireRoutine(routine.id);
      await waitFor(async () => (await eventsOf(routine.conversationId)).some((event) => event.kind === 'memory.dream' && event.status === 'done'), 30_000);
      const firstCall = model.calls[callsBefore];
      const offered = (firstCall?.request.tools ?? []).map((tool) => ('name' in tool ? tool.name : ''));
      expect(offered).toContain('memory_write');
      expect(offered).not.toContain('send');
      expect(offered).not.toContain('timer_followup');
      expect(JSON.stringify(firstCall?.request.input)).toContain('### Passada de dreaming');
      expect(JSON.stringify(model.calls[callsBefore + 1]?.request.input)).toContain(`sessão ${sessionId} · item 1`);
      expect(JSON.stringify(model.calls[callsBefore + 2]?.request.input)).toContain('movido para quinta às 16h');
      const files = await db.select().from(memory).where(and(eq(memory.agentId, mainAgentId), eq(memory.scope, 'agent')));
      expect(files.find((file) => file.path === 'notes/deploy.md')?.content).toBe(corrected);
      expect(files.find((file) => file.path === 'wiki/quinta.md')?.content).toBe(page);
      const [receipt] = await db.select().from(runUsage).where(eq(runUsage.conversationId, routine.conversationId));
      expect(receipt?.initiatorKind).toBe('routine');
      expect(receipt?.model).toBe(app.get<AppConfig>(APP_CONFIG).modelStrong);
      expect(await outboxOf(routine.conversationId)).toHaveLength(0);
    } finally {
      await db
        .delete(memory)
        .where(and(eq(memory.agentId, mainAgentId), inArray(memory.path, ['notes/deploy.md', 'notes/plantao.md', 'wiki/quinta.md', 'wiki/index.md'])));
    }
  });

  it('pauses a routine run that hits its duration cap and says so in the channel', async () => {
    const routine = await importRoutine(['reply_to: discord:chan-duration', 'max_duration_ms: 1']);
    const callsBefore = model.calls.length;
    await fireRoutine(routine.id);
    await waitFor(async () => (await sessionOf(routine.conversationId))?.status === 'paused');

    expect(model.calls.length).toBe(callsBefore);
    expect((await sessionOf(routine.conversationId))?.pauseReason).toBe('duration');
    const texts = await textsOf(routine.conversationId);
    expect(texts.some((text) => text.includes('teto de duração') && text.includes('Não é um dia sem novidade'))).toBe(true);
    const [receipt] = await db.select().from(runUsage).where(eq(runUsage.routineId, routine.id));
    expect(receipt).toMatchObject({ outcome: 'paused', initiatorKind: 'routine' });
    expect(receipt?.cuts).toEqual([{ kind: 'duration', detail: 'pausa' }]);
    await db
      .update(sessions)
      .set({ status: 'active', pauseReason: null })
      .where(eq(sessions.conversationId, routine.conversationId));
  });

  type ProbeOutcome = 'ok' | 'fail';
  type DeliveryResult = Awaited<ReturnType<typeof fakeWebhook.send>> | { ok: false; error: { kind: 'permanent'; reason: string } };
  const probeResult = (outcome: ProbeOutcome): DeliveryResult =>
    outcome === 'ok' ? { ok: true as const, value: undefined } : { ok: false as const, error: { kind: 'permanent' as const, reason: 'canal recusou' } };
  const probe = (() => {
    const waiting: Array<(outcome: ProbeOutcome) => void> = [];
    const ready: ProbeOutcome[] = [];
    let registered = false;
    return {
      release(outcome: ProbeOutcome): void {
        const next = waiting.shift();
        if (next === undefined) {
          ready.push(outcome);
        } else {
          next(outcome);
        }
      },
      register(): void {
        if (registered) {
          return;
        }
        registered = true;
        const deliver = (): Promise<DeliveryResult> =>
          new Promise<DeliveryResult>((resolve) => {
            const early = ready.shift();
            if (early === undefined) {
              waiting.push((outcome) => {
                resolve(probeResult(outcome));
              });
            } else {
              resolve(probeResult(early));
            }
          });
        app.get(ChannelRegistry).register({ channel: 'probe', send: deliver, sendApprovalRequest: deliver });
      },
    };
  })();

  const probeMessage = (conversationId: ConversationId, sourceId: string, text: string) => ({
    ...message(conversationId, sourceId, text),
    payload: { channelId: 'probe-chan', text, replyChannel: 'probe' },
  });

  const markedTurns = (path: string) => [
    [functionCall('memory_write', { path, content: noted('reportado'), after_delivery: true }, { callId: `call-${randomUUID()}` })],
    [functionCall('send', { text: 'resumo do dia' }, { callId: `call-${randomUUID()}` })],
    [assistantMessage('ok')],
  ];

  it('applies a delivery-dependent write only after the message is sent', async () => {
    probe.register();
    const conversationId = conversation();
    const path = `notes/marcador-${conversationId.slice(0, 8)}.md`;
    model.enqueue(...markedTurns(path));
    await inbox.enqueue(probeMessage(conversationId, `mark-${conversationId}`, 'mande o resumo'));
    await waitFor(async () => (await db.select().from(pendingMemoryWrites).where(eq(pendingMemoryWrites.path, path))).length === 1);
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    expect(await db.select().from(memory).where(eq(memory.path, path))).toHaveLength(0);

    probe.release('ok');
    await waitFor(async () => (await db.select().from(memory).where(eq(memory.path, path))).length === 1);
    const [pendingRow] = await db.select().from(pendingMemoryWrites).where(eq(pendingMemoryWrites.path, path));
    expect(pendingRow?.status).toBe('applied');
    expect((await outboxOf(conversationId))[0]?.status).toBe('sent');
  });

  it('does not let a newer memory file be overwritten by a late delivery-dependent write', async () => {
    probe.register();
    const conversationId = conversation();
    const path = `notes/marcador-${conversationId.slice(0, 8)}.md`;
    model.enqueue(...markedTurns(path));
    await inbox.enqueue(probeMessage(conversationId, `stale-${conversationId}`, 'mande o resumo'));
    await waitFor(async () => (await db.select().from(pendingMemoryWrites).where(eq(pendingMemoryWrites.path, path))).length === 1);
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    await app.get(MemoryRepository).writeGuarded(db, { kind: 'person', orgId, agentId: mainAgentId, personId }, { path, content: 'mais novo', expected: { kind: 'notAfter', at: new Date(Date.now() + 60_000) } }, randomUUID);

    probe.release('ok');
    await waitFor(async () => (await db.select().from(pendingMemoryWrites).where(eq(pendingMemoryWrites.path, path)))[0]?.status === 'discarded');
    expect((await db.select().from(memory).where(eq(memory.path, path)))[0]?.content).toBe('mais novo');
  });

  it('retries the second of two concurrent runs writing the same memory file instead of losing the first write', async () => {
    const first = conversation();
    const second = conversation();
    const path = `notes/conflito-${first.slice(0, 8)}.md`;
    const personScope = { kind: 'person', orgId, agentId: mainAgentId, personId } as const;
    await app.get(MemoryRepository).writeGuarded(
      db,
      personScope,
      { path, content: 'base', expected: { kind: 'absent' } },
      randomUUID,
    );
    const read = () => [functionCall('memory_read', { path }, { callId: `call-${randomUUID()}` })];
    const write = (content: string) => [functionCall('memory_write', { path, content: noted(content) }, { callId: `call-${randomUUID()}` })];
    const slow = new ScriptedModel();
    const fast = new ScriptedModel();
    slow.enqueue(read(), {
      type: 'responder',
      respond: async () => {
        await waitFor(async () => {
          const rows = await eventsOf(second);
          return rows.length > 0 && rows.every((event) => event.status === 'done');
        });
        return write('base\nA');
      },
    }, [assistantMessage('ok')], read(), write('base\nB\nA'), [assistantMessage('ok')]);
    fast.enqueue(read(), write('base\nB'), [assistantMessage('ok')]);
    activeModel = routedModel(new Map([['[conflito-lento]', slow], ['[conflito-rapido]', fast]]));
    try {
      await inbox.enqueue(message(first, `m-${first}`, '[conflito-lento] anote A'));
      await waitFor(() => Promise.resolve(slow.calls.length >= 1));
      await inbox.enqueue(message(second, `m-${second}`, '[conflito-rapido] anote B'));
      await waitFor(async () => (await eventsOf(first)).every((event) => event.status === 'done'), 30_000);
    } finally {
      activeModel = model;
    }
    const [stored] = await db.select().from(memory).where(eq(memory.path, path));
    expect(stored?.content).toBe(noted('base\nB\nA'));
    const receipts = await db.select().from(runUsage).where(eq(runUsage.conversationId, first));
    expect(receipts.map((receipt) => receipt.outcome).sort()).toEqual(['retry', 'silent']);
    expect(receipts.find((receipt) => receipt.outcome === 'retry')?.cuts).toEqual([{ kind: 'memoryConflict', detail: path }]);
    expect((await db.select().from(runUsage).where(eq(runUsage.conversationId, second))).map((receipt) => receipt.outcome)).toEqual(['silent']);
  });

  it('drops a delivery-dependent write when the run pauses before sending anything', async () => {
    probe.register();
    const conversationId = conversation();
    const path = `notes/marcador-${conversationId.slice(0, 8)}.md`;
    model.enqueue(
      pricedTurn(100_000, [functionCall('memory_write', { path, content: noted('cedo demais'), after_delivery: true }, { callId: `call-${randomUUID()}` })]),
    );
    await inbox.enqueue(probeMessage(conversationId, `early-${conversationId}`, 'faça o relatório'));
    await waitFor(async () => (await sessionOf(conversationId))?.status === 'paused');
    for (let index = 0; index < 3; index += 1) {
      probe.release('ok');
    }
    await waitFor(async () => (await outboxOf(conversationId)).every((row) => row.status === 'sent'));

    expect((await outboxOf(conversationId)).every((row) => !row.carriesEffects)).toBe(true);
    expect(await db.select().from(pendingMemoryWrites).where(eq(pendingMemoryWrites.path, path))).toHaveLength(0);
    expect(await db.select().from(memory).where(eq(memory.path, path))).toHaveLength(0);
    await db.update(sessions).set({ status: 'active', pauseReason: null }).where(eq(sessions.conversationId, conversationId));
  });

  it('carries a delivery-dependent write across an approval to the message of the resumed run', async () => {
    probe.register();
    const conversationId = conversation();
    const path = `notes/marcador-${conversationId.slice(0, 8)}.md`;
    model.enqueue(
      [functionCall('memory_write', { path, content: noted('publicado'), after_delivery: true }, { callId: `call-${randomUUID()}` })],
      [functionCall('webhook_post', { webhook: 'anuncios', content: 'novidade' }, { callId: `call-${randomUUID()}` })],
    );
    await inbox.enqueue(probeMessage(conversationId, `carry-${conversationId}`, 'publique e me avise'));
    await waitFor(async () => (await sessionOf(conversationId))?.status === 'awaiting_approval');
    expect(await db.select().from(pendingMemoryWrites).where(eq(pendingMemoryWrites.path, path))).toHaveLength(0);
    probe.release('ok');

    const [request] = await db.select().from(approvals).where(eq(approvals.conversationId, conversationId));
    model.enqueue([functionCall('send', { text: 'publiquei' }, { callId: `call-${randomUUID()}` })], [assistantMessage('ok')]);
    await inbox.enqueue({
      scope: scopeOf(conversationId),
      source: 'discord',
      sourceId: `interaction:carry-ok-${conversationId}`,
      kind: 'approval.decided',
      schemaVersion: 2,
      payload: {
        approvalId: request?.id ?? '',
        verdict: 'approved',
        decidedBy: 'owner',
        replyTo: { channel: 'probe', address: 'probe-chan' },
      },
    });
    await waitFor(async () => (await db.select().from(pendingMemoryWrites).where(eq(pendingMemoryWrites.path, path))).length === 1);
    probe.release('ok');
    await waitFor(async () => (await db.select().from(memory).where(eq(memory.path, path)))[0]?.content === noted('publicado'));
  });

  it('discards a delivery-dependent write and reports the failure to the agent once', async () => {
    probe.register();
    const conversationId = conversation();
    const path = `notes/marcador-${conversationId.slice(0, 8)}.md`;
    model.enqueue(...markedTurns(path));
    await inbox.enqueue(probeMessage(conversationId, `markfail-${conversationId}`, 'mande o resumo'));
    await waitFor(async () => (await db.select().from(pendingMemoryWrites).where(eq(pendingMemoryWrites.path, path))).length === 1);
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));

    model.enqueue(...replyTurn('tentando de novo, mais curto'));
    probe.release('fail');
    await waitFor(async () => (await db.select().from(pendingMemoryWrites).where(eq(pendingMemoryWrites.path, path)))[0]?.status === 'discarded');
    expect(await db.select().from(memory).where(eq(memory.path, path))).toHaveLength(0);

    const failures = async () => (await eventsOf(conversationId)).filter((event) => event.kind === 'outbox.failed');
    await waitFor(async () => (await failures())[0]?.status === 'done');
    expect((await failures())[0]?.payload).toMatchObject({ text: 'resumo do dia', reason: 'canal recusou' });
    const retry = async () => (await outboxOf(conversationId)).find((row) => (row.body as { text: string }).text === 'tentando de novo, mais curto');
    await waitFor(async () => (await retry()) !== undefined);
    expect((await retry())?.notifyOnFailure).toBe(false);

    probe.release('fail');
    await waitFor(async () => (await retry())?.status === 'failed');
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await failures()).toHaveLength(1);
  });

  it('releases a routine paused in the home conversation with a continue sent from the channel', async () => {
    const routine = await importRoutine(['reply_to: discord:chan-home', 'max_duration_ms: 1']);
    await fireRoutine(routine.id);
    await waitFor(async () => (await sessionOf(routine.conversationId))?.status === 'paused');
    await db.update(routines).set({ maxDurationMs: null }).where(eq(routines.id, routine.id));

    const channelConversation = conversation();
    model.enqueue(...replyTurn('seguindo no canal'), ...replyTurn('rotina retomada'));
    await inbox.enqueue(message(channelConversation, `home-go-${channelConversation}`, 'continue'));
    await waitFor(async () => (await sessionOf(routine.conversationId))?.status === 'active');
    const released = (await eventsOf(routine.conversationId)).find((event) => event.source === 'control');
    expect(released).toMatchObject({ controlIntent: 'continue' });
    await waitFor(async () => (await eventsOf(routine.conversationId)).every((event) => event.status === 'done'));
  });

  it('stops a routine run in the home conversation with "<agente> pare" sent from the channel', async () => {
    const routine = await importRoutine(['reply_to: discord:chan-home-stop']);
    model.enqueue({
      type: 'responder',
      respond: async () => {
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        return [functionCall('send', { text: 'não deveria sair' }, { callId: `call-${randomUUID()}` })];
      },
    });
    await fireRoutine(routine.id);
    await waitFor(async () => (await eventsOf(routine.conversationId)).some((event) => event.status === 'processing'));
    const channelConversation = conversation();
    await inbox.enqueue(message(channelConversation, `home-stop-${channelConversation}`, 'tester pare'));
    await waitFor(async () =>
      (await eventsOf(routine.conversationId)).some((event) => event.kind === 'timer.due' && event.status === 'cancelled'),
    );
    expect((await textsOf(routine.conversationId)).includes('não deveria sair')).toBe(false);
  });

  it('asks for approval when a routine writes outside its declared scope', async () => {
    const routine = await importRoutine(['reply_to: discord:chan-scope', 'allowed_tools: [send]']);
    model.enqueue([
      functionCall('timer_followup', { note: 'fora do escopo', in_minutes: 10, at: null }, { callId: `call-${randomUUID()}` }),
    ]);
    await fireRoutine(routine.id);
    await waitFor(async () => (await sessionOf(routine.conversationId))?.status === 'awaiting_approval');

    const [request] = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.conversationId, routine.conversationId), eq(approvals.status, 'pending')));
    expect(request?.toolName).toBe('timer_followup');
    expect(await db.select().from(timers).where(and(eq(timers.conversationId, routine.conversationId), eq(timers.kind, 'followup')))).toHaveLength(0);

    model.enqueue(...replyTurn('lembrete criado'));
    await inbox.enqueue({
      scope: scopeOf(routine.conversationId),
      source: 'discord',
      sourceId: `interaction:scope-ok-${routine.id}`,
      kind: 'approval.decided',
      schemaVersion: 2,
      payload: {
        approvalId: request?.id ?? '',
        verdict: 'approved',
        decidedBy: 'owner',
        replyTo: { channel: 'discord', address: 'chan-scope' },
      },
    });
    await waitFor(async () => (await sessionOf(routine.conversationId))?.status === 'active');
    expect(await db.select().from(timers).where(and(eq(timers.conversationId, routine.conversationId), eq(timers.kind, 'followup')))).toHaveLength(1);
  });

  it('skips a routine run without calling the model when a required file is missing', async () => {
    const routine = await importRoutine([
      'reply_to: discord:chan-required',
      'alert_to: discord:owner-dm',
      'required_files:',
      '  - person:nao-existe.md',
    ]);
    const callsBefore = model.calls.length;
    await fireRoutine(routine.id);
    const receiptsOf = () => db.select().from(runUsage).where(eq(runUsage.routineId, routine.id));
    await waitFor(async () => (await receiptsOf()).length === 1);

    expect(model.calls.length).toBe(callsBefore);
    expect((await receiptsOf())[0]).toMatchObject({
      outcome: 'failed',
      cuts: [{ kind: 'requiredMemory', detail: 'person:nao-existe.md' }],
    });
    const notice = (await outboxOf(routine.conversationId)).find((row) =>
      (row.body as { text: string }).text.includes('person:nao-existe.md'),
    );
    expect(notice?.body).toMatchObject({ address: 'owner-dm' });
    const due = (await eventsOf(routine.conversationId)).filter(
      (event) => event.kind === 'timer.due' && (event.payload as { routineId?: string }).routineId === routine.id,
    );
    expect(due.length).toBeGreaterThan(0);
    expect(due.every((event) => event.status === 'done')).toBe(true);
  });

  it('alerts the owner once for a routine occurrence that never ran, counting only since the last control change', async () => {
    const hour = (new Date().getUTCHours() + 22) % 24;
    const schedule = `schedule: FREQ=DAILY;BYHOUR=${String(hour)};BYMINUTE=0;BYSECOND=0`;
    const missing = await importRoutine(['timezone: UTC', 'reply_to: discord:chan-hb', 'alert_to: discord:owner-dm']);
    const recorded = await importRoutine(['timezone: UTC', 'reply_to: discord:chan-hb2', 'alert_to: discord:owner-dm']);
    const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    for (const routine of [missing, recorded]) {
      await db.update(routines).set({ rrule: schedule.replace('schedule: ', ''), updatedAt: lastWeek }).where(eq(routines.id, routine.id));
      await db.update(timers).set({ createdAt: lastWeek, rrule: schedule.replace('schedule: ', '') }).where(eq(timers.routineId, routine.id));
    }
    const occurrence = new Date();
    occurrence.setUTCHours(hour, 0, 0, 0);
    if (occurrence.getTime() > Date.now()) {
      occurrence.setUTCDate(occurrence.getUTCDate() - 1);
    }
    await db.insert(runUsage).values({
      id: randomUUID(),
      runId: runIdOf(randomUUID()),
      orgId,
      agentId: mainAgentId,
      agentVersionId: agentVersionIdOf(randomUUID()),
      conversationId: recorded.conversationId,
      originEventId: null,
      model: 'gpt-6-luna',
      modelCalls: 1,
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      durationMs: 0,
      costUsd: 0,
      outcome: 'silent',
      initiatorKind: 'routine',
      initiatorId: recorded.id,
      routineId: recorded.id,
      occurrenceDueAt: occurrence,
    });

    const alertsOf = (routineId: RoutineId) => db.select().from(routineAlerts).where(eq(routineAlerts.routineId, routineId));
    await db.update(agents).set({ updatedAt: new Date() }).where(eq(agents.id, mainAgentId));
    await app.get(HeartbeatService).check(new Date());
    expect(await alertsOf(missing.id)).toHaveLength(0);

    await db.update(agents).set({ updatedAt: lastWeek }).where(eq(agents.id, mainAgentId));
    await db.update(orgs).set({ controlsChangedAt: lastWeek }).where(eq(orgs.id, orgId));
    await app.get(HeartbeatService).check(new Date());
    await app.get(HeartbeatService).check(new Date());

    expect(await alertsOf(missing.id)).toEqual([expect.objectContaining({ occurrenceDueAt: occurrence })]);
    expect(await alertsOf(recorded.id)).toHaveLength(0);
    const alerts = (await outboxOf(missing.conversationId)).filter((row) =>
      (row.body as { text: string }).text.includes('devia ter rodado'),
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.body).toMatchObject({ address: 'owner-dm' });
    expect((alerts[0]?.body as { text: string }).text).toContain(`A rotina ${missing.slug} devia ter rodado`);
  });

  it('stops a run in progress on "pare" without applying its effects', async () => {
    const conversationId = conversation();
    const path = `notes/parada-${conversationId.slice(0, 8)}.md`;
    model.enqueue(
      [functionCall('memory_write', { path, content: noted('não deve valer') }, { callId: `call-${randomUUID()}` })],
      {
        type: 'responder',
        respond: async () => {
          await new Promise((resolve) => setTimeout(resolve, 3_000));
          return [functionCall('send', { text: 'terminei' }, { callId: `call-${randomUUID()}` })];
        },
      },
    );
    await inbox.enqueue(message(conversationId, `slow-${conversationId}`, 'faça a tarefa longa'));
    await waitFor(async () => (await eventsOf(conversationId)).some((event) => event.status === 'processing'));
    await inbox.enqueue(message(conversationId, `stop-${conversationId}`, 'pare'));
    await waitFor(async () => (await eventsOf(conversationId)).find((event) => event.sourceId === `slow-${conversationId}`)?.status === 'cancelled');

    const stopEvent = (await eventsOf(conversationId)).find((event) => event.sourceId === `stop-${conversationId}`);
    expect(stopEvent).toMatchObject({ status: 'done', controlIntent: 'stop' });
    expect(await db.select().from(memory).where(eq(memory.path, path))).toHaveLength(0);
    const texts = await textsOf(conversationId);
    expect(texts).toContain('Parei a run como você pediu. Nada do que ela fez foi aplicado.');
    expect(texts).not.toContain('terminei');
    const [receipt] = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
    expect(receipt).toMatchObject({ outcome: 'stopped' });
    expect(receipt?.cuts).toEqual(expect.arrayContaining([{ kind: 'stop', detail: 'pedido da pessoa' }]));
  });

  it('holds worker and scheduler on "pausar tudo" and runs again on "retomar tudo"', async () => {
    const conversationId = conversation();
    await inbox.enqueue(message(conversationId, `pause-all-${conversationId}`, 'pausar tudo'));
    await waitFor(async () => (await textsOf(conversationId)).some((text) => text.includes('pausar tudo')));
    try {
      const routine = await importRoutine(['reply_to: discord:chan-paused']);
      const callsBefore = model.calls.length;
      await inbox.enqueue(message(conversationId, `held-${conversationId}`, 'ainda roda?'));
      await fireRoutine(routine.id);
      await settle();
      expect(model.calls.length).toBe(callsBefore);
      expect((await eventsOf(conversationId)).find((event) => event.sourceId === `held-${conversationId}`)?.status).toBe('pending');
      const [timer] = await db.select().from(timers).where(eq(timers.routineId, routine.id));
      expect(timer?.dueAt.getTime()).toBeLessThan(Date.now());
      await db.update(routines).set({ status: 'disabled' }).where(eq(routines.id, routine.id));
    } finally {
      model.enqueue(...replyTurn('voltei a rodar'));
      await inbox.enqueue(message(conversationId, `resume-all-${conversationId}`, 'retomar tudo'));
    }
    await waitFor(async () => (await textsOf(conversationId)).includes('voltei a rodar'));
    expect((await eventsOf(conversationId)).find((event) => event.sourceId === `held-${conversationId}`)?.status).toBe('done');
  });

  it('removes write tools in read-only mode and keeps send', async () => {
    const conversationId = conversation();
    await inbox.enqueue(message(conversationId, `ro-on-${conversationId}`, 'modo leitura'));
    await waitFor(async () => (await textsOf(conversationId)).some((text) => text.includes('modo só leitura')));
    try {
      model.enqueue(...replyTurn('só leio'));
      await inbox.enqueue(message(conversationId, `ro-msg-${conversationId}`, 'grave uma nota'));
      await waitFor(async () => (await textsOf(conversationId)).includes('só leio'));
      const tools = (model.lastCall?.request.tools ?? []).map((tool) => ('name' in tool ? tool.name : ''));
      expect(tools).toContain('send');
      expect(tools).toContain('memory_read');
      expect(tools).not.toContain('memory_write');
      expect(tools).not.toContain('timer_followup');
      const prompt = model.lastCall?.request.systemInstructions ?? '';
      expect(prompt).toContain('## send');
      expect(prompt).toContain('## memory_read');
      expect(prompt).not.toContain('## memory_write');
      expect(prompt).not.toContain('## timer_followup');
    } finally {
      await inbox.enqueue(message(conversationId, `ro-off-${conversationId}`, 'modo escrita'));
      await waitFor(async () => (await textsOf(conversationId)).some((text) => text.includes('modo escrita de volta')));
    }
  });

  it('offers webhook_post only with the webhooks of the agent and refuses the others after approval', async () => {
    const limitedAgentId = await seedAgent(`limited-${randomUUID().slice(0, 8)}`, 'Agente sem webhooks.', ['send', 'webhook_post']);
    const conversationId = conversation();
    model.enqueue([
      functionCall('webhook_post', { webhook: 'anuncios', content: 'sem permissão' }, { callId: `call-${randomUUID()}` }),
    ]);
    await inbox.enqueue(message(conversationId, `limited-${conversationId}`, 'poste nos anúncios', limitedAgentId));
    await waitFor(async () => (await sessionOf(conversationId))?.status === 'awaiting_approval');
    const offered = (model.lastCall?.request.tools ?? []).flatMap((tool) =>
      'name' in tool && tool.name === 'webhook_post' && 'description' in tool ? [tool.description] : [],
    );
    expect(offered).toEqual([expect.stringContaining('Webhooks: nenhum liberado para este agente.')]);

    const [request] = await db.select().from(approvals).where(eq(approvals.conversationId, conversationId));
    model.enqueue(...replyTurn('não tenho esse webhook'));
    await inbox.enqueue({
      scope: scopeOf(conversationId, limitedAgentId),
      source: 'discord',
      sourceId: `interaction:limited-${conversationId}`,
      kind: 'approval.decided',
      schemaVersion: 2,
      payload: {
        approvalId: request?.id ?? '',
        verdict: 'approved',
        decidedBy: 'owner',
        replyTo: { channel: 'discord', address: 'chan-test' },
      },
    });
    await waitFor(async () => (await textsOf(conversationId)).includes('não tenho esse webhook'));
    expect(JSON.stringify(model.lastCall?.request.input)).toContain('Nenhum webhook liberado para este agente.');
    expect((await outboxOf(conversationId)).filter((row) => row.channel === 'webhook')).toHaveLength(0);
  });

  it('imports an agent file idempotently and versions only what changes the behaviour', async () => {
    const slug = `imported-${randomUUID().slice(0, 8)}`;
    const importer = app.get(AgentImportService);
    const file = (overrides: Readonly<{ displayName?: string; instructions?: string; toolNames?: ReadonlyArray<string> }>) =>
      serializeAgentDefinition({
        slug,
        displayName: overrides.displayName ?? 'Importado',
        avatarUrl: null,
        description: 'Agente importado no teste.',
        model: 'fast',
        toolNames: overrides.toolNames ?? ['send'],
        toolConfig: {},
        limits: {},
        instructions: overrides.instructions ?? 'Primeira versão.',
      });

    expect(await importer.importFile(file({}), orgId)).toEqual({
      ok: true,
      value: { slug, outcome: 'created', version: 1, warnings: [] },
    });
    const created = await app.get(AgentDirectory).findBySlug(orgId, slug);
    if (!created.ok) {
      throw new Error('agent was not created');
    }
    seededAgents.push(created.value.id);
    expect(await importer.importFile(file({}), orgId)).toMatchObject({ value: { outcome: 'unchanged', version: 1 } });
    expect(await importer.importFile(file({ displayName: 'Renomeado' }), orgId)).toMatchObject({
      value: { outcome: 'identityUpdated', version: 1 },
    });
    expect(await importer.importFile(file({ displayName: 'Renomeado', instructions: 'Segunda versão.' }), orgId)).toMatchObject({
      value: { outcome: 'newVersion', version: 2 },
    });

    const resolved = await app.get(AgentDirectory).resolve(created.value.id);
    expect(resolved).toMatchObject({
      ok: true,
      value: { identity: { displayName: 'Renomeado' }, version: { version: 2, instructions: 'Segunda versão.' } },
    });
    expect(await db.select().from(agentVersions).where(eq(agentVersions.agentId, created.value.id))).toHaveLength(2);
    expect(await importer.importFile(file({ toolNames: ['send', 'sned'] }), orgId)).toEqual({
      ok: false,
      error: { kind: 'tools', error: { kind: 'unknownTools', toolNames: ['sned'] } },
    });
    expect(await importer.withoutFile(orgId, [])).toContain(slug);
    expect(await importer.withoutFile(orgId, [slug])).not.toContain(slug);
  });

  it('keeps an archived agent out of routing, timers and runs until it is activated again', async () => {
    const slug = `retired-${randomUUID().slice(0, 8)}`;
    const agentId = await seedAgent(slug, 'Agente que vai ser arquivado.', ['send']);
    const directory = app.get(AgentDirectory);
    const lifecycle = app.get(AgentLifecycleService);
    const conversationId = conversation();
    const timerId = timerIdOf(randomUUID());
    const dueNow = () => db.transaction((tx) => app.get(TimerRepository).lockDue(tx, new Date(), 1_000));

    expect(await lifecycle.setStatus(orgId, slug, 'archived', new Date())).toEqual({
      ok: true,
      value: { slug, from: 'active', to: 'archived' },
    });
    expect(await lifecycle.setStatus(orgId, slug, 'archived', new Date())).toMatchObject({ value: { from: 'archived' } });

    expect((await directory.listActive(orgId)).map((card) => card.slug)).not.toContain(slug);
    expect(routeToAgent(`${slug}, oi`, await directory.listActive(orgId), 'no-default')).toEqual({
      kind: 'ignore',
      reason: 'noAgent',
    });
    expect(await directory.resolve(agentId)).toEqual({ ok: false, error: { kind: 'agentArchived', slug } });
    expect(await directory.findBySlug(orgId, slug)).toMatchObject({ ok: true, value: { status: 'archived' } });
    expect(await seedAgent(slug, 'Tentativa de reimportar.', ['send']).catch((error: unknown) => String(error))).toContain(
      'está arquivado',
    );

    const routineOfRetired = ['---', `slug: r-${slug}`, `agent: ${slug}`, 'schedule: FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0', 'reply_to: discord:chan-retired', '---', '', 'Rotina de agente arquivado.', ''].join('\n');
    expect(await app.get(RoutineImportService).importFile(routineOfRetired, orgId, personId, new Date())).toEqual({
      ok: true,
      value: { slug: `r-${slug}`, outcome: 'skippedInactiveAgent' },
    });
    expect(await app.get(RoutineRepository).findBySlug(orgId, `r-${slug}`)).toBeNull();

    await db.insert(timers).values({
      id: timerId,
      orgId,
      agentId,
      conversationId,
      kind: 'followup',
      dueAt: new Date(Date.now() - 60_000),
      payload: { note: 'não deve disparar', replyTo: { channel: 'discord', address: 'chan-test' } },
    });
    expect((await dueNow()).map((timer) => timer.id)).not.toContain(timerId);
    await db.delete(timers).where(eq(timers.id, timerId));

    await inbox.enqueue(message(conversationId, `retired-${conversationId}`, 'oi', agentId));
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.classifiedAt !== null));
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect((await eventsOf(conversationId)).map((event) => event.status)).toEqual(['pending']);
    const staleKeys = await app.get(InboxRepository).keysWithPendingOlderThan(new Date(Date.now() + 60_000));
    expect(staleKeys.map((key) => key.agentId)).not.toContain(agentId);

    model.enqueue(...replyTurn('voltei'));
    expect(await lifecycle.setStatus(orgId, slug, 'active', new Date())).toMatchObject({ value: { from: 'archived', to: 'active' } });
    await app.get(TriggerService).triggerRun({ agentId, conversationId });
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
    expect(await outboxOf(conversationId)).toHaveLength(1);
  });

  it('fails the run once, without retry, when the agent version names a tool that does not exist', async () => {
    const brokenAgentId = await seedAgent(`broken-${randomUUID().slice(0, 8)}`, 'Agente com tool errada.', ['send']);
    await db.update(agentVersions).set({ toolNames: ['send', 'sned'] }).where(eq(agentVersions.agentId, brokenAgentId));
    const conversationId = conversation();
    await inbox.enqueue(message(conversationId, `broken-${conversationId}`, 'oi', brokenAgentId));
    await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'failed'));

    const [event] = await eventsOf(conversationId);
    const receipts = await db.select().from(runUsage).where(eq(runUsage.conversationId, conversationId));
    expect(event?.attempts).toBe(1);
    expect(receipts.map((receipt) => receipt.outcome)).toEqual(['failed']);
    expect(receipts[0]?.modelCalls).toBe(0);
  });

  it('understands a paraphrased command through the model classifier and ignores a doubtful one', async () => {
    const conversationId = conversation();
    classifier.next = { intent: 'pause_agent', target: 'tester-two', confidence: 0.9 };
    await inbox.enqueue(message(conversationId, `nl-pause-${conversationId}`, 'segura o segundo agente um pouco, por favor'));
    await waitFor(async () => (await db.select().from(agents).where(eq(agents.id, otherAgentId)))[0]?.paused === true);
    expect((await textsOf(conversationId)).some((text) => text.includes('Entendi: pausar tester-two'))).toBe(true);

    await inbox.enqueue(message(conversationId, `nl-resume-${conversationId}`, 'tester-two retomar'));
    await waitFor(async () => (await db.select().from(agents).where(eq(agents.id, otherAgentId)))[0]?.paused === false);

    classifier.next = { intent: 'stop', target: null, confidence: 0.5 };
    model.enqueue(...replyTurn('ok, sem crypto'));
    await inbox.enqueue(message(conversationId, `nl-doubt-${conversationId}`, 'pare de falar de crypto'));
    await waitFor(async () => (await textsOf(conversationId)).includes('ok, sem crypto'));
    const doubtful = (await eventsOf(conversationId)).find((event) => event.sourceId === `nl-doubt-${conversationId}`);
    expect(doubtful).toMatchObject({ status: 'done', controlIntent: 'none' });
  });

  it('pauses every new run once the monthly budget is spent and lets continue release one', async () => {
    const conversationId = conversation();
    const spentId = await spendMonthlyBudget(otherAgentId);
    try {
      const callsBefore = model.calls.length;
      await inbox.enqueue(message(conversationId, `month-${conversationId}`, 'oi', otherAgentId));
      await waitFor(async () => (await db.select().from(sessions).where(eq(sessions.conversationId, conversationId)))[0]?.status === 'paused');
      expect(model.calls.length).toBe(callsBefore);
      const [pausedSession] = await db.select().from(sessions).where(eq(sessions.conversationId, conversationId));
      expect(pausedSession?.pauseReason).toBe('monthly');
      expect((await textsOf(conversationId)).some((text) => text.includes('orçamento mensal deste agente acabou'))).toBe(true);

      model.enqueue(...replyTurn('liberado uma vez'));
      await inbox.enqueue(message(conversationId, `month-go-${conversationId}`, 'continue', otherAgentId));
      await waitFor(async () => (await textsOf(conversationId)).includes('liberado uma vez'));
      await waitFor(async () => (await eventsOf(conversationId)).every((event) => event.status === 'done'));
      const [released] = await db.select().from(sessions).where(eq(sessions.conversationId, conversationId));
      expect(released?.status).toBe('active');

      await inbox.enqueue(message(conversationId, `month-again-${conversationId}`, 'e agora?', otherAgentId));
      await waitFor(async () => (await db.select().from(sessions).where(eq(sessions.conversationId, conversationId)))[0]?.status === 'paused');

      await db.delete(runUsage).where(eq(runUsage.id, spentId));
      model.enqueue(...replyTurn('mês novo, orçamento novo'));
      await inbox.enqueue(message(conversationId, `month-new-${conversationId}`, 'ainda pausado?', otherAgentId));
      await waitFor(async () => (await textsOf(conversationId)).includes('mês novo, orçamento novo'));
      const [renewed] = await db.select().from(sessions).where(eq(sessions.conversationId, conversationId));
      expect(renewed).toMatchObject({ status: 'active', pauseReason: null });
    } finally {
      await db.delete(runUsage).where(eq(runUsage.id, spentId));
    }
  });
});
