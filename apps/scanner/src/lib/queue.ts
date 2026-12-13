import { withStore } from './idb';

/**
 * Durable queue for scans taken while offline (IndexedDB, survives reloads and crashes).
 * enqueue resolves only after the transaction committed, so a result is never shown for a scan that could be lost.
 * Entries are removed only after the server acknowledged their scanId; uploads are idempotent, so retries are safe.
 */
export interface QueuedScan {
  scanId: string;
  qrToken: string;
  direction: 'entry' | 'exit';
  method: 'qr_online' | 'qr_offline';
  scannedAt: string;
  localResult: string;
}
export interface ScanQueue {
  enqueue(scan: QueuedScan): Promise<void>;
  pending(limit: number): Promise<QueuedScan[]>;
  count(): Promise<number>;
  acknowledge(scanIds: string[]): Promise<void>;
}

export class IdbScanQueue implements ScanQueue {
  constructor(private readonly db: IDBDatabase) {}
  async enqueue(scan: QueuedScan) {
    // add() (not put) so a repeated scanId can never overwrite the first record.
    await withStore(this.db, 'scans', 'readwrite', (s) => {
      const r = s.add(scan);
      r.onerror = (e) => { if (r.error?.name === 'ConstraintError') e.preventDefault(); };
      return r;
    }).catch((e: unknown) => { if ((e as { name?: string })?.name !== 'ConstraintError') throw e; });
  }
  async pending(limit: number) {
    const all = ((await withStore(this.db, 'scans', 'readonly', (s) => s.getAll())) ?? []) as QueuedScan[];
    return all.sort((a, b) => Date.parse(a.scannedAt) - Date.parse(b.scannedAt)).slice(0, limit);
  }
  async count() { return ((await withStore(this.db, 'scans', 'readonly', (s) => s.count())) ?? 0) as number; }
  async acknowledge(scanIds: string[]) {
    await withStore(this.db, 'scans', 'readwrite', (s) => { for (const id of scanIds) s.delete(id); });
  }
}

/** What this device knows about each ticket. Only this device's own scans are visible: it cannot see other gates (see SECURITY.md). */
export interface LedgerEntry { tid: string; state: 'inside' | 'left' }
export class IdbLedger {
  constructor(private readonly db: IDBDatabase) {}
  async get(tid: string) { return (await withStore(this.db, 'ledger', 'readonly', (s) => s.get(tid))) as LedgerEntry | undefined; }
  async set(e: LedgerEntry) { await withStore(this.db, 'ledger', 'readwrite', (s) => { s.put(e); }); }
}

export class IdbMeta {
  constructor(private readonly db: IDBDatabase) {}
  async get<T>(key: string) { return (await withStore(this.db, 'meta', 'readonly', (s) => s.get(key))) as T | undefined; }
  async set(key: string, value: unknown) { await withStore(this.db, 'meta', 'readwrite', (s) => { s.put(value, key); }); }
  async clear(key: string) { await withStore(this.db, 'meta', 'readwrite', (s) => { s.delete(key); }); }
}
