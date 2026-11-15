import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { assistantMessage, functionCall, ScriptedModel } from '@openai/agents/testing';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENT_MODEL } from './core/agent/agent.service';
import { CoreModule } from './core/core.module';
import { DB, type Database } from './core/db/db.module';
import { events, memory, outbox, sessionItems, sessions, timers } from './core/db/schema';
import { InboxService } from './core/inbox/inbox.service';
import { ChatModule } from './features/chat/chat.module';
import { MemoryModule } from './features/memory/memory.module';
import { TimersModule } from './features/timers/timers.module';
import { SchedulerService } from './core/scheduler/scheduler.service';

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
  const userIds: string[] = [];
  let app: INestApplicationContext;
  let db: Database;
  let inbox: InboxService;

  const message = (userId: string, sourceId: string, text: string) => ({
    userId,
    source: 'discord',
    sourceId,
    kind: 'message.received',
    payload: { channelId: 'chan-test', text },
  });

  const eventsOf = (userId: string) => db.select().from(events).where(eq(events.userId, userId));
  const outboxOf = (userId: string) => db.select().from(outbox).where(eq(outbox.userId, userId));

  beforeAll(async () => {
    process.env.RUN_TRIGGER_DELAY_MS = '500';
    const moduleRef = await Test.createTestingModule({ imports: [CoreModule, ChatModule, MemoryModule, TimersModule] })
      .overrideProvider(AGENT_MODEL)
      .useValue(model)
      .compile();
    app = await moduleRef.init();
    db = app.get(DB);
    inbox = app.get(InboxService);
  });

  afterAll(async () => {
    const owned = await db.select({ id: sessions.id }).from(sessions).where(inArray(sessions.userId, userIds));
    const sessionIds = owned.map((row) => row.id);
    if (sessionIds.length > 0) {
      await db.delete(sessionItems).where(inArray(sessionItems.sessionId, sessionIds));
      await db.delete(sessions).where(inArray(sessions.id, sessionIds));
    }
    await db.delete(outbox).where(inArray(outbox.userId, userIds));
    await db.delete(memory).where(inArray(memory.userId, userIds));
    await db.delete(timers).where(inArray(timers.userId, userIds));
    await db.delete(events).where(inArray(events.userId, userIds));
    await app.close();
  });

  it('turns a message into one outbox row and persists the session', async () => {
    const userId = randomUUID();
    userIds.push(userId);
    model.enqueue(...replyTurn('olá!'));
    expect(await inbox.enqueue(message(userId, `m-${userId}`, 'oi'))).toBe('enqueued');
    await waitFor(async () => (await eventsOf(userId)).every((event) => event.status === 'done'));
    const rows = await outboxOf(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.body).toEqual({ address: 'chan-test', text: 'olá!' });
    const [session] = await db.select().from(sessions).where(eq(sessions.userId, userId));
    const items = await db.select().from(sessionItems).where(eq(sessionItems.sessionId, session?.id ?? ''));
    expect(items.length).toBeGreaterThanOrEqual(3);
  });

  it('ignores a duplicate source id', async () => {
    const userId = randomUUID();
    userIds.push(userId);
    model.enqueue(...replyTurn('uma vez'));
    expect(await inbox.enqueue(message(userId, `dup-${userId}`, 'oi'))).toBe('enqueued');
    expect(await inbox.enqueue(message(userId, `dup-${userId}`, 'oi'))).toBe('duplicate');
    await waitFor(async () => (await eventsOf(userId)).every((event) => event.status === 'done'));
    expect(await eventsOf(userId)).toHaveLength(1);
    expect(await outboxOf(userId)).toHaveLength(1);
  });

  it('answers a burst of messages in a single run', async () => {
    const userId = randomUUID();
    userIds.push(userId);
    model.enqueue(...replyTurn('respondo as três'));
    await Promise.all(['a', 'b', 'c'].map((text) => inbox.enqueue(message(userId, `${text}-${userId}`, text))));
    await waitFor(async () => (await eventsOf(userId)).every((event) => event.status === 'done'));
    const runIds = new Set((await eventsOf(userId)).map((event) => event.runId));
    expect(runIds.size).toBe(1);
    expect(await outboxOf(userId)).toHaveLength(1);
    const lastInput = JSON.stringify(model.lastCall?.request.input);
    expect(lastInput).toContain('respondo as três');
  });

  it('persists a learned preference and loads it in the next run', async () => {
    const userId = randomUUID();
    userIds.push(userId);
    model.enqueue(
      [functionCall('memory_write', { path: 'instructions.md', content: 'Responder sempre em inglês.' }, { callId: `call-${randomUUID()}` })],
      ...replyTurn('ok, anotado'),
    );
    await inbox.enqueue(message(userId, `pref-${userId}`, 'sempre responda em inglês'));
    await waitFor(async () => (await eventsOf(userId)).every((event) => event.status === 'done'));
    const stored = await db.select().from(memory).where(eq(memory.userId, userId));
    expect(stored).toEqual([expect.objectContaining({ path: 'instructions.md', content: 'Responder sempre em inglês.' })]);

    model.enqueue(...replyTurn('hello'));
    await inbox.enqueue(message(userId, `next-${userId}`, 'oi'));
    await waitFor(async () => (await outboxOf(userId)).length === 2);
    expect(JSON.stringify(model.lastCall?.request.input)).toContain('Responder sempre em inglês.');
    const [session] = await db.select().from(sessions).where(eq(sessions.userId, userId));
    const items = await db.select().from(sessionItems).where(eq(sessionItems.sessionId, session?.id ?? ''));
    expect(JSON.stringify(items.map((row) => row.item))).not.toContain('Memória carregada');
  });

  it('fires a follow-up once as a timer.due event that starts a new run', async () => {
    const userId = randomUUID();
    userIds.push(userId);
    model.enqueue(
      [functionCall('timer_followup', { note: 'perguntar do deploy', in_minutes: 5, at: null }, { callId: `call-${randomUUID()}` })],
      ...replyTurn('combinado, te pergunto em 5 min'),
    );
    await inbox.enqueue(message(userId, `fu-${userId}`, 'me lembre do deploy em 5 min'));
    await waitFor(async () => (await outboxOf(userId)).length === 1);
    const [timer] = await db.select().from(timers).where(eq(timers.userId, userId));
    expect(timer).toMatchObject({ kind: 'followup', status: 'active' });

    await db.update(timers).set({ dueAt: new Date(Date.now() - 1_000) }).where(eq(timers.userId, userId));
    model.enqueue(...replyTurn('e o deploy?'));
    const scheduler = app.get(SchedulerService);
    await scheduler.tick(new Date());
    await scheduler.tick(new Date());
    await waitFor(async () => (await outboxOf(userId)).length === 2);

    const timerEvents = (await eventsOf(userId)).filter((event) => event.kind === 'timer.due');
    expect(timerEvents).toHaveLength(1);
    const [fired] = await db.select().from(timers).where(eq(timers.userId, userId));
    expect(fired?.status).toBe('done');
    const replies = (await outboxOf(userId)).map((row) => (row.body as { text: string; address: string }));
    expect(replies).toContainEqual({ address: 'chan-test', text: 'e o deploy?' });
  });
});
