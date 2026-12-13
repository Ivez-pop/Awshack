import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { importEd25519PublicKey, signTicketToken } from '@contracts/shared/ticket-token';
import { ScannerApiError } from '../src/lib/api';
import type { ScannerApi } from '../src/lib/api';
import { ScanEngine } from '../src/lib/engine';
import { openScannerDb } from '../src/lib/idb';
import { IdbLedger, IdbScanQueue } from '../src/lib/queue';

const NOW = new Date('2026-03-14T09:00:00Z');
const nowS = Math.floor(NOW.getTime() / 1000);
let dbN = 0;

async function setup() {
  const kp = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as unknown as { publicKey: CryptoKey; privateKey: CryptoKey };
  const key = await importEd25519PublicKey(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
  const sign = async (d: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.sign('Ed25519', kp.privateKey, d));
  const ticket = (tid: string, over: { exp?: number; eid?: string } = {}) => signTicketToken({ v: 1, kid: 'k1', tid, eid: 'e1', tt: 'general', exp: nowS + 3600, ...over }, sign);
  const db = await openScannerDb(`engine-${dbN++}`);
  const queue = new IdbScanQueue(db);
  const ledger = new IdbLedger(db);
  const calls = { submit: [] as unknown[], sync: [] as unknown[][] };
  const api = { online: true, serverResult: 'accepted' as string, syncImpl: undefined as undefined | ((s: unknown[]) => unknown[]) };
  const fake: ScannerApi = {
    submitScan: async (s) => { if (!api.online) throw new ScannerApiError(0, 'offline'); calls.submit.push(s); return { scanId: s.scanId, result: api.serverResult as never }; },
    syncScans: async (scans) => { if (!api.online) throw new ScannerApiError(0, 'offline'); calls.sync.push(scans); return (api.syncImpl ? api.syncImpl(scans) : scans.map((s) => ({ scanId: s.scanId, result: 'accepted' }))) as never; },
    fetchKeys: async () => [],
    fetchSnapshot: async () => ({ keys: [], revokedTicketIds: [], generatedAt: NOW.toISOString() }),
  };
  const revoked = new Set<string>();
  const engine = new ScanEngine({ api: fake, queue, ledger, eventId: 'e1', keys: () => ({ k1: key }), revoked: () => revoked, now: () => NOW });
  return { engine, queue, ledger, api, calls, ticket, revoked };
}

describe('ScanEngine', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => { s = await setup(); });

  it('online: trusts the server verdict and queues nothing', async () => {
    s.api.serverResult = 'duplicate';
    const r = await s.engine.scan(await s.ticket('t1'), 'entry');
    expect(r).toMatchObject({ result: 'duplicate', source: 'server', queued: false });
    expect(await s.queue.count()).toBe(0);
  });
  it('offline: accepts a valid ticket locally and queues it with the local decision', async () => {
    s.api.online = false;
    const r = await s.engine.scan(await s.ticket('t1'), 'entry');
    expect(r).toMatchObject({ result: 'accepted', source: 'local', queued: true });
    expect((await s.queue.pending(5))[0]).toMatchObject({ method: 'qr_offline', localResult: 'accepted', direction: 'entry' });
  });
  it('offline: catches a repeat of the same ticket on this device, and exit without entry', async () => {
    s.api.online = false;
    const t = await s.ticket('t1');
    expect((await s.engine.scan(t, 'entry') as { result: string }).result).toBe('accepted');
    expect((await s.engine.scan(t, 'entry') as { result: string }).result).toBe('duplicate');
    expect((await s.engine.scan(await s.ticket('t2'), 'exit') as { result: string }).result).toBe('not_admitted');
    expect((await s.engine.scan(t, 'exit') as { result: string }).result).toBe('accepted');
  });
  it('offline: rejects forged, expired and other-event tickets (and still queues them for the audit trail)', async () => {
    s.api.online = false;
    const good = await s.ticket('t1');
    const results = [
      (await s.engine.scan(good.slice(0, -3) + 'AAA', 'entry') as { result: string }).result,
      (await s.engine.scan(await s.ticket('t2', { exp: nowS - 1 }), 'entry') as { result: string }).result,
      (await s.engine.scan(await s.ticket('t3', { eid: 'other' }), 'entry') as { result: string }).result,
    ];
    expect(results).toEqual(['invalid_signature', 'expired', 'wrong_event']);
    expect(await s.queue.count()).toBe(3);
  });
  it('online acceptance is remembered so a later offline repeat is caught', async () => {
    const t = await s.ticket('t1');
    await s.engine.scan(t, 'entry');
    s.api.online = false;
    expect((await s.engine.scan(t, 'entry') as { result: string }).result).toBe('duplicate');
  });
  it('does not hide client errors: a revoked device (401) is an error, not an offline fallback', async () => {
    const e = new ScanEngine({ api: { ...(await fakeApi(401)) }, queue: s.queue, ledger: s.ledger, eventId: 'e1', keys: () => ({}), now: () => NOW });
    await expect(e.scan(await s.ticket('t1'), 'entry')).rejects.toMatchObject({ status: 401 });
    expect(await s.queue.count()).toBe(0);
  });
  it('offline: refuses entry for a ticket on the revocation list, still queues it, and does not remember it as inside', async () => {
    s.api.online = false;
    s.revoked.add('t-revoked');
    const r = await s.engine.scan(await s.ticket('t-revoked'), 'entry');
    expect(r).toMatchObject({ result: 'revoked', source: 'local', queued: true });
    expect((await s.queue.pending(10))[0]).toMatchObject({ localResult: 'revoked' });
    expect(await s.ledger.get('t-revoked')).toBeUndefined();
  });

  it('offline: a ticket revoked after the person came in can still leave', async () => {
    s.api.online = false;
    expect(await s.engine.scan(await s.ticket('t-in'), 'entry')).toMatchObject({ result: 'accepted' });
    s.revoked.add('t-in');
    expect(await s.engine.scan(await s.ticket('t-in'), 'exit')).toMatchObject({ result: 'accepted' });
  });

  it('online: the server decides; the local revocation list is not consulted', async () => {
    s.revoked.add('t-x');
    s.api.serverResult = 'accepted';
    expect(await s.engine.scan(await s.ticket('t-x'), 'entry')).toMatchObject({ result: 'accepted', source: 'server' });
  });

  it('rejects non-ticket input without queueing it', async () => {
    expect(await s.engine.scan('hello', 'entry')).toEqual({ error: 'not_a_ticket' });
    expect(await s.queue.count()).toBe(0);
  });

  describe('sync', () => {
    it('uploads oldest first, acknowledges what the server returned, and reports disagreements', async () => {
      s.api.online = false;
      const t = await s.ticket('t1');
      await s.engine.scan(t, 'entry');
      await s.engine.scan(await s.ticket('t2'), 'entry');
      s.api.online = true;
      s.api.syncImpl = (scans) => (scans as { scanId: string }[]).map((x, i) => ({ scanId: x.scanId, result: i === 0 ? 'duplicate' : 'accepted' }));
      const r = await s.engine.sync();
      expect(r).toMatchObject({ sent: 2, offline: false });
      expect(r.disagreements).toHaveLength(1);
      expect(r.disagreements[0]).toMatchObject({ local: 'accepted', server: 'duplicate' });
      expect(await s.queue.count()).toBe(0);
    });
    it('keeps everything queued while the network is down, then succeeds later without duplicates', async () => {
      s.api.online = false;
      await s.engine.scan(await s.ticket('t1'), 'entry');
      expect(await s.engine.sync()).toMatchObject({ sent: 0, offline: true });
      expect(await s.queue.count()).toBe(1);
      s.api.online = true;
      expect(await s.engine.sync()).toMatchObject({ sent: 1 });
      expect((s.calls.sync[0] as { scanId: string }[]).length).toBe(1);
    });
    it('keeps scans the server did not acknowledge', async () => {
      s.api.online = false;
      await s.engine.scan(await s.ticket('t1'), 'entry');
      await s.engine.scan(await s.ticket('t2'), 'entry');
      s.api.online = true;
      s.api.syncImpl = (scans) => [{ scanId: (scans[0] as { scanId: string }).scanId, result: 'accepted' }];
      expect(await s.engine.sync()).toMatchObject({ sent: 1 });
      expect(await s.queue.count()).toBe(1);
    });
    it('discards unsendable queue entries instead of poisoning every batch', async () => {
      await s.queue.enqueue({ scanId: 'not-a-uuid', qrToken: 'x'.repeat(30), direction: 'entry', method: 'qr_offline', scannedAt: NOW.toISOString(), localResult: 'accepted' });
      const r = await s.engine.sync();
      expect(r).toMatchObject({ sent: 0, dropped: 1 });
      expect(await s.queue.count()).toBe(0);
    });
  });
});

async function fakeApi(status: number): Promise<ScannerApi> {
  const fail = async () => { throw new ScannerApiError(status, 'nope'); };
  return { submitScan: fail, syncScans: fail, fetchKeys: fail, fetchSnapshot: fail };
}
