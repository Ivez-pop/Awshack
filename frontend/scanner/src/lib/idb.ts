// Minimal promise wrapper over IndexedDB. Three stores: scans (offline queue), ledger (local per-ticket state), meta (device credentials, keys).
export const STORES = ['scans', 'ledger', 'meta'] as const;
export type StoreName = (typeof STORES)[number];

const KEY_PATH: Record<StoreName, string | undefined> = { scans: 'scanId', ledger: 'tid', meta: undefined };

export function openScannerDb(name = 'gate-scanner', factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, 1);
    req.onupgradeneeded = () => {
      for (const s of STORES) req.result.createObjectStore(s, KEY_PATH[s] ? { keyPath: KEY_PATH[s] } : undefined);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Runs fn inside one transaction; resolves after the transaction COMMITS (so data is durable when this returns). */
export function withStore<T>(db: IDBDatabase, store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onabort = () => reject(tx.error);
  });
}
