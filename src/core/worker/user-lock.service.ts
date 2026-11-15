import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/db.module';
import { err, ok, type Result } from '../shared/result';

export type LockBusy = Readonly<{ kind: 'busy'; userId: string }>;

@Injectable()
export class UserLockService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async withUserLock<T>(userId: string, work: () => Promise<T>): Promise<Result<T, LockBusy>> {
    const client = await this.pool.connect();
    try {
      const locked = await client.query<{ acquired: boolean }>(
        'select pg_try_advisory_lock(hashtext($1)) as acquired',
        [userId],
      );
      if (locked.rows[0]?.acquired !== true) {
        return err({ kind: 'busy', userId });
      }
      try {
        return ok(await work());
      } finally {
        await client.query('select pg_advisory_unlock(hashtext($1))', [userId]);
      }
    } finally {
      client.release();
    }
  }
}
