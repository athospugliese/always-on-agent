import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, ne, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { outbox } from '../db/schema';
import type { EventScope } from '../inbox/inbox.types';
import type { DeliveryIdentity } from '../registry/channel.registry';
import type { OutboxDraft } from './outbox.core';
import {
  agentIdOf,
  approvalIdOf,
  conversationIdOf,
  orgIdOf,
  outboxIdOf,
  runIdOf,
  type AgentId,
  type ApprovalId,
  type ConversationId,
  type OrgId,
  type OutboxId,
  type RunId,
} from '../shared/ids';

export type OutboxMessage = Readonly<{
  id: OutboxId;
  channel: string;
  kind: 'message' | 'approval_request';
  address: string;
  text: string;
  approvalId: ApprovalId | null;
  identity: DeliveryIdentity | null;
  attempts: number;
  runId: RunId;
  orgId: OrgId;
  agentId: AgentId;
  conversationId: ConversationId;
  notifyOnFailure: boolean;
}>;

type ClaimedRow = Readonly<{
  id: string;
  channel: string;
  kind: string;
  body: unknown;
  attempts: number;
  created_at: string;
  run_id: string;
  org_id: string;
  agent_id: string;
  conversation_id: string;
  notify_on_failure: boolean;
}>;

const toMessage = (row: ClaimedRow): OutboxMessage => {
  const body = row.body as {
    address: string;
    text: string;
    approvalId?: string;
    identity?: DeliveryIdentity;
  };
  return {
    id: outboxIdOf(row.id),
    channel: row.channel,
    kind: row.kind === 'approval_request' ? 'approval_request' : 'message',
    address: body.address,
    text: body.text,
    approvalId: body.approvalId === undefined ? null : approvalIdOf(body.approvalId),
    identity: body.identity ?? null,
    attempts: row.attempts,
    runId: runIdOf(row.run_id),
    orgId: orgIdOf(row.org_id),
    agentId: agentIdOf(row.agent_id),
    conversationId: conversationIdOf(row.conversation_id),
    notifyOnFailure: row.notify_on_failure,
  };
};

@Injectable()
export class OutboxRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insertDrafts(
    executor: Executor,
    scope: EventScope,
    runId: RunId,
    drafts: ReadonlyArray<OutboxDraft>,
    identity: DeliveryIdentity,
    notifyOnFailure = true,
    carriesEffects = true,
  ): Promise<void> {
    if (drafts.length === 0) {
      return;
    }
    await executor.insert(outbox).values(
      drafts.map((draft) => ({
        id: outboxIdOf(randomUUID()),
        orgId: scope.orgId,
        agentId: scope.agentId,
        conversationId: scope.conversationId,
        runId,
        channel: draft.channel,
        kind: draft.kind,
        body: { ...draft.body, identity },
        notifyOnFailure,
        carriesEffects,
      })),
    );
  }

  async claimPending(
    channels: ReadonlyArray<string>,
    limit: number,
    leaseMs: number,
  ): Promise<ReadonlyArray<OutboxMessage>> {
    if (channels.length === 0) {
      return [];
    }
    const result = await this.db.execute<ClaimedRow>(sql`
      update outbox set attempts = attempts + 1, locked_until = now() + make_interval(secs => ${leaseMs / 1000})
      where id in (
        select id from outbox
        where status = 'pending' and (locked_until is null or locked_until < now()) and channel in (${sql.join(
          channels.map((channel) => sql`${channel}`),
          sql`, `,
        )})
        order by created_at
        limit ${limit}
        for update skip locked
      )
      returning id, channel, kind, body, attempts, created_at, run_id, org_id, agent_id, conversation_id, notify_on_failure`);
    return [...result.rows]
      .sort((left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime())
      .map(toMessage);
  }

  async markSent(executor: Executor, id: OutboxId, claimedAttempts: number): Promise<boolean> {
    const updated = await executor
      .update(outbox)
      .set({ status: 'sent', sentAt: sql`now()`, lockedUntil: null })
      .where(and(eq(outbox.id, id), eq(outbox.attempts, claimedAttempts)))
      .returning({ id: outbox.id });
    return updated.length > 0;
  }

  async markFailed(executor: Executor, id: OutboxId, claimedAttempts: number): Promise<boolean> {
    const updated = await executor
      .update(outbox)
      .set({ status: 'failed', lockedUntil: null })
      .where(and(eq(outbox.id, id), eq(outbox.attempts, claimedAttempts)))
      .returning({ id: outbox.id });
    return updated.length > 0;
  }

  async unsentCount(executor: Executor, runId: RunId): Promise<number> {
    const rows = await executor
      .select({ id: outbox.id })
      .from(outbox)
      .where(and(eq(outbox.runId, runId), eq(outbox.carriesEffects, true), ne(outbox.status, 'sent')));
    return rows.length;
  }
}
