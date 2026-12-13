import { importEd25519PublicKey } from '@contracts/shared/ticket-token';
import * as gates from '@contracts/modules/gates/schemas';
import type { SCAN_RESULTS } from '@contracts/shared/types';
import { ScannerApiError } from './api';
import type { ScannerApi } from './api';
import { verifyLocally } from './local-verification';
import type { IdbLedger, QueuedScan, ScanQueue } from './queue';

export type Result = (typeof SCAN_RESULTS)[number];
export type ScanView = { scanId: string; result: Result; source: 'server' | 'local'; queued: boolean };
export interface Disagreement { scanId: string; local: string; server: string }
export interface SyncReport { sent: number; dropped: number; disagreements: Disagreement[]; offline: boolean }

interface Ledger { get(tid: string): Promise<{ tid: string; state: 'inside' | 'left' } | undefined>; set(e: { tid: string; state: 'inside' | 'left' }): Promise<void> }
export interface EngineDeps {
  api: ScannerApi;
  queue: ScanQueue;
  ledger: Ledger | IdbLedger;
  eventId: string;
  keys: () => Record<string, CryptoKey>;
  /** Ticket ids revoked as of the last offline-data refresh. Entry is refused locally for these; the server re-checks on sync. */
  revoked?: () => ReadonlySet<string>;
  /** Ticket types this gate admits as of the last refresh; empty or absent = all. Entry of another type is refused locally as wrong_gate. */
  allowedTypes?: () => readonly string[];
  now?: () => Date;
  newId?: () => string;
}

const BATCH = 200;

/**
 * Door logic. Server decisions are authoritative; when the server cannot be reached the device decides locally
 * (signature, expiry, event, and duplicates it has seen itself), queues the scan, and the server re-judges it on sync.
 */
export class ScanEngine {
  private readonly now: () => Date;
  private readonly newId: () => string;
  constructor(private readonly d: EngineDeps) {
    this.now = d.now ?? (() => new Date());
    this.newId = d.newId ?? (() => crypto.randomUUID());
  }

  async scan(qrToken: string, direction: 'entry' | 'exit'): Promise<ScanView | { error: 'not_a_ticket' }> {
    // Anything the server would reject with 400 must never enter the queue, or it would poison every later batch.
    if (qrToken.length < 20 || qrToken.length > 4096) return { error: 'not_a_ticket' };
    const base = { scanId: this.newId(), qrToken, direction, scannedAt: this.now().toISOString() };

    try {
      const out = await this.d.api.submitScan({ ...base, method: 'qr_online' });
      if (out.result === 'accepted') await this.remember(qrToken, direction);
      return { scanId: out.scanId, result: out.result, source: 'server', queued: false };
    } catch (e) {
      if (!(e instanceof ScannerApiError) || !e.retryable) throw e;
    }

    const local = await this.decideLocally(qrToken, direction);
    await this.d.queue.enqueue({ ...base, method: 'qr_offline', localResult: local });
    return { scanId: base.scanId, result: local, source: 'local', queued: true };
  }

  /** Leaving is never refused for expiry (the server does the same), so an exit checks the token as of time 0. */
  private nowSecondsFor(direction: 'entry' | 'exit') { return direction === 'exit' ? 0 : Math.floor(this.now().getTime() / 1000); }

  private async decideLocally(token: string, direction: 'entry' | 'exit'): Promise<Result> {
    const v = await verifyLocally(token, { keys: this.d.keys(), eventId: this.d.eventId, nowSeconds: this.nowSecondsFor(direction) });
    if (v.result !== 'accepted') return v.result;
    if (direction === 'entry' && !gates.gateAllowsTicketType(this.d.allowedTypes?.(), v.payload.tt)) return 'wrong_gate';
    if (direction === 'entry' && this.d.revoked?.().has(v.payload.tid)) return 'revoked'; // leaving stays allowed so the headcount stays true
    const known = await this.d.ledger.get(v.payload.tid);
    if (direction === 'entry' && known) return 'duplicate';
    if (direction === 'exit' && known?.state !== 'inside') return 'not_admitted';
    await this.d.ledger.set({ tid: v.payload.tid, state: direction === 'entry' ? 'inside' : 'left' });
    return 'accepted';
  }

  /** Keeps the local ledger in step with what the server admitted, so later offline duplicates are caught. */
  private async remember(token: string, direction: 'entry' | 'exit') {
    const v = await verifyLocally(token, { keys: this.d.keys(), eventId: this.d.eventId, nowSeconds: this.nowSecondsFor(direction) });
    if (v.result === 'accepted') await this.d.ledger.set({ tid: v.payload.tid, state: direction === 'entry' ? 'inside' : 'left' });
  }

  private inflight?: Promise<SyncReport>;

  /** Uploads queued scans. Returns where the server disagreed with the device (e.g. double entry via another gate). Overlapping calls share one upload. */
  sync(): Promise<SyncReport> {
    return (this.inflight ??= this.uploadQueued().finally(() => { this.inflight = undefined; }));
  }

  private async uploadQueued(): Promise<SyncReport> {
    const batch = await this.d.queue.pending(BATCH);
    const wire = (q: QueuedScan) => ({ scanId: q.scanId, qrToken: q.qrToken, direction: q.direction, method: q.method, scannedAt: q.scannedAt, localResult: parseResult(q.localResult) });
    const valid = batch.filter((q) => gates.ScanSubmission.safeParse(wire(q)).success);
    const invalid = batch.filter((q) => !valid.includes(q));
    if (invalid.length) await this.d.queue.acknowledge(invalid.map((q) => q.scanId)); // unsendable entries are discarded, never retried forever
    if (!valid.length) return { sent: 0, dropped: invalid.length, disagreements: [], offline: false };
    try {
      const outcomes = await this.d.api.syncScans(valid.map(wire));
      const byId = new Map(outcomes.map((o) => [o.scanId, o]));
      const acked = valid.filter((q) => byId.has(q.scanId));
      await this.d.queue.acknowledge(acked.map((q) => q.scanId));
      const disagreements = acked.filter((q) => byId.get(q.scanId)!.result !== q.localResult).map((q) => ({ scanId: q.scanId, local: q.localResult, server: byId.get(q.scanId)!.result }));
      return { sent: acked.length, dropped: invalid.length, disagreements, offline: false };
    } catch (e) {
      if (e instanceof ScannerApiError && e.retryable) return { sent: 0, dropped: invalid.length, disagreements: [], offline: true };
      throw e;
    }
  }
}

const parseResult = (s: string) => (gates.ScanSubmission.shape.localResult.safeParse(s).success ? (s as Result) : undefined);

export async function importKeys(list: { kid: string; publicKey: string }[]): Promise<Record<string, CryptoKey>> {
  const out: Record<string, CryptoKey> = {};
  for (const k of list) out[k.kid] = await importEd25519PublicKey(Uint8Array.from(atob(k.publicKey), (c) => c.charCodeAt(0)));
  return out;
}
