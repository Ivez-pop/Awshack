import { beforeEach, describe, expect, it, vi } from 'vitest';

const log: string[] = [];
let failOn: string | undefined;
const run = async (sql: string) => {
  log.push(sql);
  if (sql === failOn) throw new Error('boom');
  return { rows: [{ n: 1 }], rowCount: null }; // pg reports rowCount null for some commands
};
const client = { query: run, release: () => { log.push('release'); } };
const pool = { query: run, connect: async () => client, end: async () => { log.push('end'); } };

vi.mock('pg', () => ({ default: { Pool: function Pool() { return pool; } } }));

const { createPgDb } = await import('../../src/database/pg');

describe('createPgDb', () => {
  beforeEach(() => { log.length = 0; failOn = undefined; });

  it('runs plain queries on the pool and maps a null rowCount to 0', async () => {
    const { db } = createPgDb('postgres://unused');
    expect(await db.query('select 1')).toEqual({ rows: [{ n: 1 }], rowCount: 0 });
  });

  it('commits and releases the client when the callback resolves', async () => {
    const { db } = createPgDb('postgres://unused');
    expect(await db.transaction(async (tx) => { await tx.query('A'); return 'ok'; })).toBe('ok');
    expect(log).toEqual(['BEGIN', 'A', 'COMMIT', 'release']);
  });

  it('rolls back, releases and rethrows when the callback throws', async () => {
    const { db } = createPgDb('postgres://unused');
    await expect(db.transaction(async (tx) => { await tx.query('A'); throw new Error('nope'); })).rejects.toThrow('nope');
    expect(log).toEqual(['BEGIN', 'A', 'ROLLBACK', 'release']);
  });

  it('joins an enclosing transaction instead of opening a second one', async () => {
    const { db } = createPgDb('postgres://unused');
    await db.transaction((tx) => tx.transaction(async (inner) => { await inner.query('A'); }));
    expect(log).toEqual(['BEGIN', 'A', 'COMMIT', 'release']);
  });

  it('rolls back the whole transaction when a nested callback fails', async () => {
    const { db } = createPgDb('postgres://unused');
    await expect(db.transaction((tx) => tx.transaction(async () => { throw new Error('inner'); }))).rejects.toThrow('inner');
    expect(log).toEqual(['BEGIN', 'ROLLBACK', 'release']);
  });

  it('close() ends the pool', async () => {
    const { close } = createPgDb('postgres://unused');
    await close();
    expect(log).toEqual(['end']);
  });
});
