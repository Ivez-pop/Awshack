import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { openScannerDb } from '../src/lib/idb';
import { IdbLedger, IdbScanQueue } from '../src/lib/queue';
import type { QueuedScan } from '../src/lib/queue';

const q = (id: string, at: string, over: Partial<QueuedScan> = {}): QueuedScan => ({ scanId: id, qrToken: 't'.repeat(30), direction: 'entry', method: 'qr_offline', scannedAt: at, localResult: 'accepted', ...over });
let n = 0;
const fresh = async () => { const db = await openScannerDb(`db-${n++}`); return { db, queue: new IdbScanQueue(db), ledger: new IdbLedger(db) }; };

describe('IdbScanQueue', () => {
  let c: Awaited<ReturnType<typeof fresh>>;
  beforeEach(async () => { c = await fresh(); });

  it('persists across reopening the database (survives a page reload)', async () => {
    await c.queue.enqueue(q('a', '2026-03-14T09:00:00Z'));
    c.db.close();
    const reopened = new IdbScanQueue(await openScannerDb(`db-${n - 1}`));
    expect((await reopened.pending(10)).map((x) => x.scanId)).toEqual(['a']);
  });
  it('returns the oldest scans first and honours the limit', async () => {
    await c.queue.enqueue(q('late', '2026-03-14T10:00:00Z'));
    await c.queue.enqueue(q('early', '2026-03-14T08:00:00Z'));
    await c.queue.enqueue(q('mid', '2026-03-14T09:00:00Z'));
    expect((await c.queue.pending(2)).map((x) => x.scanId)).toEqual(['early', 'mid']);
    expect(await c.queue.count()).toBe(3);
  });
  it('never overwrites an existing scanId', async () => {
    await c.queue.enqueue(q('a', '2026-03-14T09:00:00Z', { localResult: 'accepted' }));
    await c.queue.enqueue(q('a', '2026-03-14T09:05:00Z', { localResult: 'duplicate' }));
    const all = await c.queue.pending(10);
    expect(all).toHaveLength(1);
    expect(all[0]!.localResult).toBe('accepted');
  });
  it('acknowledge removes only the given scans', async () => {
    await c.queue.enqueue(q('a', '2026-03-14T09:00:00Z'));
    await c.queue.enqueue(q('b', '2026-03-14T09:01:00Z'));
    await c.queue.acknowledge(['a', 'unknown']);
    expect((await c.queue.pending(10)).map((x) => x.scanId)).toEqual(['b']);
  });
  it('ledger stores per-ticket state', async () => {
    expect(await c.ledger.get('t1')).toBeUndefined();
    await c.ledger.set({ tid: 't1', state: 'inside' });
    expect(await c.ledger.get('t1')).toEqual({ tid: 't1', state: 'inside' });
  });
});
