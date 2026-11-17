import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { outbox } from '../db/schema';
import type { OutboxDraft } from './outbox.core';

export type OutboxMessage = Readonly<{
  id: string;
  channel: string;
  kind: 'message' | 'approval_request';
  address: string;
  text: string;
  approvalId: string | null;
  attempts: number;
}>;

type ClaimedRow = Readonly<{
  id: string;
  channel: string;
  kind: string;
  body: unknown;
  attempts: number;
  created_at: string;
}>;

const toMessage = (row: ClaimedRow): OutboxMessage => {
  const body = row.body as { address: string; text: string; approvalId?: string };
  return {
    id: row.id,
    channel: row.channel,
    kind: row.kind === 'approval_request' ? 'approval_request' : 'message',
    address: body.address,
    text: body.text,
    approvalId: body.approvalId ?? null,
    attempts: row.attempts,
  };
};

@Injectable()
export class OutboxRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insertDrafts(
    executor: Executor,
    userId: string,
    runId: string,
    drafts: ReadonlyArray<OutboxDraft>,
  ): Promise<void> {
    if (drafts.length === 0) {
      return;
    }
    await executor.insert(outbox).values(
      drafts.map((draft) => ({
        id: randomUUID(),
        userId,
        runId,
        channel: draft.channel,
        kind: draft.kind,
        body: draft.body,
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
      returning id, channel, kind, body, attempts, created_at`);
    return [...result.rows]
      .sort((left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime())
      .map(toMessage);
  }

  async markSent(id: string, claimedAttempts: number): Promise<void> {
    await this.db
      .update(outbox)
      .set({ status: 'sent', sentAt: sql`now()`, lockedUntil: null })
      .where(and(eq(outbox.id, id), eq(outbox.attempts, claimedAttempts)));
  }

  async markFailed(id: string, claimedAttempts: number): Promise<void> {
    await this.db
      .update(outbox)
      .set({ status: 'failed', lockedUntil: null })
      .where(and(eq(outbox.id, id), eq(outbox.attempts, claimedAttempts)));
  }
}
