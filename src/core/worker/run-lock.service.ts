import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/db.module';
import { inboxKeyText } from '../inbox/inbox.core';
import type { InboxKey } from '../inbox/inbox.types';
import { err, ok, type Result } from '../shared/result';

export type LockBusy = Readonly<{ kind: 'busy'; key: InboxKey }>;

@Injectable()
export class RunLockService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async withRunLock<T>(key: InboxKey, work: () => Promise<T>): Promise<Result<T, LockBusy>> {
    const lockKey = inboxKeyText(key);
    const client = await this.pool.connect();
    try {
      const locked = await client.query<{ acquired: boolean }>(
        'select pg_try_advisory_lock(hashtextextended($1, 0)) as acquired',
        [lockKey],
      );
      if (locked.rows[0]?.acquired !== true) {
        return err({ kind: 'busy', key });
      }
      try {
        return ok(await work());
      } finally {
        await client.query('select pg_advisory_unlock(hashtextextended($1, 0))', [lockKey]);
      }
    } finally {
      client.release();
    }
  }
}
