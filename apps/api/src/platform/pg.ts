import pg from 'pg';
import type { Db } from '@cep/shared';

const wrap = (q: pg.Pool | pg.PoolClient, root: pg.Pool): Db => ({
  query: async (sql, params) => {
    const r = await q.query(sql, params as unknown[]);
    return { rows: r.rows, rowCount: r.rowCount ?? 0 };
  },
  transaction: async (fn) => {
    if (q !== root) return fn(wrap(q, root)); // already inside a transaction: join it
    const client = await root.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(wrap(client, root));
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  },
});

export function createPgDb(connectionString: string): { db: Db; close: () => Promise<void> } {
  const pool = new pg.Pool({ connectionString, max: 10 });
  return { db: wrap(pool, pool), close: () => pool.end() };
}
