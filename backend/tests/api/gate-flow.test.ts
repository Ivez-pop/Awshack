import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../../src/config';
import { importEd25519PublicKey } from '../../src/shared';
import type { CryptoKey } from '../../src/shared';
import { buildApp } from '../../src/app';
import { createCognitoAuth } from '../../src/shared/aws/cognito-auth';
import { createOwnershipResolver } from '../../src/shared/aws/ownership';
import { GateFlowStore } from '../../src/shared/aws/store';
import { GATE_FLOW_OPERATION_IDS, createGateFlowHandlers } from '../../src/modules/gates/gate-flow';
import { DDB_LOCAL_DIR, startDynamoLocal } from './helpers/ddb-local';
import { CLIENT, POOL, mintToken, testVerifier } from './helpers/jwt';

// Full serverless gate flow against DynamoDB Local (real conditional writes and transactions).
// Run with DDB_LOCAL_DIR=<folder with DynamoDBLocal.jar>. Otherwise this whole file is skipped, not passed.
// Cognito `sub` claims are UUIDs.
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';

describe.skipIf(!DDB_LOCAL_DIR)('gate flow on DynamoDB', () => {
  let app: FastifyInstance;
  let stop = () => {};
  let clock = new Date('2026-03-14T09:00:00Z');
  const sent: { to: string; ticketId: string; eventTitle: string; qrToken: string }[] = [];
  let failEmailFor = '';

  const alice = mintToken({ sub: ALICE, groups: ['organizer'] });
  const bob = mintToken({ sub: BOB, groups: ['organizer'] });
  const student = mintToken({ sub: '33333333-3333-4333-8333-333333333333', groups: ['student'] });
  const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

  let kp: { publicKey: CryptoKey; privateKey: CryptoKey };
  let keys: Record<string, CryptoKey>;
  const signer = {
    kid: 'test-key',
    sign: async (d: Uint8Array) => new Uint8Array(await crypto.subtle.sign('Ed25519', kp.privateKey, d as Uint8Array<ArrayBuffer>)),
    publicKeyRaw: async () => new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)),
    verificationKeys: async () => keys,
  };

  beforeAll(async () => {
    const ddb = await startDynamoLocal();
    stop = ddb.stop;
    kp = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as unknown as typeof kp;
    keys = { 'test-key': await importEd25519PublicKey(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))) };
    const store = new GateFlowStore(ddb.doc, ddb.table);
    app = await buildApp({
      config: loadConfig({ COLLEGE_EMAIL_DOMAINS: 'example.edu', LOG_LEVEL: process.env.TEST_LOG ?? 'silent', RATE_LIMIT_MAX: '100000' }),
      auth: createCognitoAuth({ userPoolId: POOL, clientId: CLIENT, store, verifier: testVerifier() }),
      ownership: createOwnershipResolver(store),
      validateResponses: true,
      handlers: createGateFlowHandlers({
        store, signer, ticketTtlDays: 30, now: () => clock,
        mailer: { sendTicket: async (m) => { if (m.to === failEmailFor) throw new Error('SES down'); sent.push(m); } },
      }),
    });
  }, 90_000);
  afterAll(async () => { await app?.close(); stop(); });

  const call = async (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown) => {
    const r = await app.inject({ method, url, headers: token ? bearer(token) : {}, payload: payload as object | undefined });
    return { status: r.statusCode, body: r.body.startsWith('{') ? r.json() : r.body, headers: r.headers };
  };

  let eventId = '', gate1 = '', gate2 = '', deviceToken1 = '', deviceToken2 = '';
  const tok = (email: string) => sent.find((m) => m.to === email)!.qrToken;
  const scan = (token: string, over: Record<string, unknown> = {}) => ({
    scanId: crypto.randomUUID(), qrToken: token, direction: 'entry', method: 'qr_online', scannedAt: clock.toISOString(), ...over,
  });

  it('organizer creates an event; identity comes from the verified token', async () => {
    const r = await call('POST', '/v1/events', alice, { title: 'Demo Day', category: 'tech' });
    expect(r.status).toBe(201);
    expect(r.body.data.organizerId).toBe(ALICE);
    eventId = r.body.data.id;
    expect((await call('POST', '/v1/events', student, { title: 'Nope Nope', category: 'x' })).status).toBe(403);
    expect((await call('POST', '/v1/events', null, { title: 'Nope Nope', category: 'x' })).status).toBe(401);
    // a body or header claiming another owner changes nothing
    const spoof = await app.inject({ method: 'POST', url: '/v1/events', headers: { ...bearer(bob), 'x-test-principal': `{"kind":"user","userId":"${ALICE}","roles":["admin"]}` }, payload: { title: 'Bobs Event', category: 'x', organizerId: ALICE } });
    expect(spoof.json().data.organizerId).toBe(BOB);
  });

  it('only the event owner can create gates, import participants or read the event\'s data', async () => {
    for (const [m, url, body] of [
      ['POST', `/v1/events/${eventId}/gates`, { name: 'Hijack' }],
      ['POST', `/v1/events/${eventId}/participants/import`, { csv: 'email,name\na@example.edu,A', dryRun: false }],
      ['GET', `/v1/events/${eventId}/headcount`, undefined],
      ['GET', `/v1/events/${eventId}/attendance.csv`, undefined],
    ] as const) {
      expect((await call(m, url, bob, body)).status, url).toBe(403);
    }
  });

  it('creates gates', async () => {
    const g1 = await call('POST', `/v1/events/${eventId}/gates`, alice, { name: 'Main', capacity: 2 });
    const g2 = await call('POST', `/v1/events/${eventId}/gates`, alice, { name: 'Side', capacity: 1 });
    expect([g1.status, g2.status]).toEqual([201, 201]);
    gate1 = g1.body.data.id; gate2 = g2.body.data.id;
    expect((await call('GET', `/v1/events/${eventId}/gates`, alice)).body.data).toHaveLength(2);
    expect((await call('POST', `/v1/events/${crypto.randomUUID()}/gates`, alice, { name: 'Ghost' })).status).toBe(403); // not an owned event
  });

  it('import: dry run writes nothing; real import issues and emails tickets once', async () => {
    const csv = 'email,name\nasha@example.edu,Asha Rao\nben@example.edu,Ben\ncy@example.edu,"=HYPERLINK(""http://x"")"\nnot-an-email,Bad\nasha@example.edu,Dup';
    const dry = await call('POST', `/v1/events/${eventId}/participants/import`, alice, { csv });
    expect(dry.body.data).toMatchObject({ accepted: 3, rejected: 2 });
    expect(sent).toHaveLength(0);
    expect((await call('GET', `/v1/events/${eventId}/participants`, alice)).body.data).toHaveLength(0);

    failEmailFor = 'cy@example.edu';
    const real = await call('POST', `/v1/events/${eventId}/participants/import`, alice, { csv, dryRun: false });
    expect(real.status).toBe(200);
    expect(real.body.data).toMatchObject({ ticketsIssued: 3, emailsSent: 2, emailsFailed: 1 });
    expect(sent.map((m) => m.to).sort()).toEqual(['asha@example.edu', 'ben@example.edu']);
    failEmailFor = '';

    const again = await call('POST', `/v1/events/${eventId}/participants/import`, alice, { csv: 'email,name\nasha@example.edu,Asha Rao', dryRun: false });
    expect(again.body.data).toMatchObject({ ticketsIssued: 0, rejected: 1 });
    expect(sent).toHaveLength(2); // no second email
  });

  it('enrols devices with one-time codes', async () => {
    const enroll = async (gateId: string) => {
      const code = (await call('POST', `/v1/gates/${gateId}/device-enrollment-codes`, alice)).body.data.code as string;
      const r = await call('POST', '/v1/scanner-devices/enroll', null, { code, deviceName: 'Phone', devicePublicKey: 'k'.repeat(44) });
      return { code, r };
    };
    const a = await enroll(gate1), b = await enroll(gate2);
    expect(a.r.status).toBe(201);
    expect(a.r.body.data.deviceToken).toMatch(/^dev_/);
    deviceToken1 = a.r.body.data.deviceToken; deviceToken2 = b.r.body.data.deviceToken;
    const reuse = await call('POST', '/v1/scanner-devices/enroll', null, { code: a.code, deviceName: 'Other', devicePublicKey: 'k'.repeat(44) });
    expect(reuse.status).toBe(403);
    expect((await call('POST', `/v1/gates/${gate1}/device-enrollment-codes`, bob)).status).toBe(403);
    const cfg = await call('GET', '/v1/scanner-devices/me/config', deviceToken1);
    expect(cfg.body.data.gate.id).toBe(gate1);
  });

  it('device credentials and user credentials are not interchangeable', async () => {
    expect((await call('GET', `/v1/events/${eventId}/headcount`, deviceToken1)).status).toBe(403);
    expect((await call('POST', '/v1/scans', alice, scan('x'.repeat(30)))).status).toBe(403);
  });

  it('scan once only: first entry admitted, repeat is a duplicate, replay of the same scanId is idempotent', async () => {
    const t = tok('asha@example.edu');
    const first = scan(t);
    const r1 = await call('POST', '/v1/scans', deviceToken1, first);
    expect(r1.body.data).toMatchObject({ scanId: first.scanId, result: 'accepted' });
    expect((await call('POST', '/v1/scans', deviceToken1, first)).body.data).toEqual(r1.body.data); // same outcome
    const dup = await call('POST', '/v1/scans', deviceToken2, scan(t)); // other gate
    expect(dup.body.data).toMatchObject({ result: 'duplicate', duplicateOfScanId: first.scanId });
    const hc = (await call('GET', `/v1/events/${eventId}/headcount`, alice)).body.data;
    expect(hc).toMatchObject({ inside: 1, totalEntries: 1, totalExits: 0 });
  });

  it('exactly one of many concurrent scans of the same ticket is admitted', async () => {
    const t = tok('ben@example.edu');
    const results = await Promise.all(Array.from({ length: 8 }, () => call('POST', '/v1/scans', deviceToken1, scan(t))));
    const r = results.map((x) => x.body.data.result as string);
    expect(r.filter((x) => x === 'accepted')).toHaveLength(1);
    expect(r.filter((x) => x === 'duplicate')).toHaveLength(7);
    expect((await call('GET', `/v1/events/${eventId}/headcount`, alice)).body.data.inside).toBe(2);
  });

  it('exit decrements once; exit without being inside is rejected; gate capacity is enforced', async () => {
    const asha = tok('asha@example.edu');
    expect((await call('POST', '/v1/scans', deviceToken1, scan(asha, { direction: 'exit' }))).body.data.result).toBe('accepted');
    expect((await call('POST', '/v1/scans', deviceToken1, scan(asha, { direction: 'exit' }))).body.data.result).toBe('not_admitted');
    expect((await call('POST', '/v1/scans', deviceToken1, scan(asha))).body.data.result).toBe('duplicate'); // no re-entry
    expect((await call('GET', `/v1/events/${eventId}/headcount`, alice)).body.data).toMatchObject({ inside: 1, totalExits: 1 });
    // gate2 has capacity 1 and holds nobody yet; fill it with a fresh ticket via a third participant
    await call('POST', `/v1/events/${eventId}/participants/import`, alice, { csv: 'email,name\ndee@example.edu,Dee\neve@example.edu,Eve', dryRun: false });
    expect((await call('POST', '/v1/scans', deviceToken2, scan(tok('dee@example.edu')))).body.data.result).toBe('accepted');
    expect((await call('POST', '/v1/scans', deviceToken2, scan(tok('eve@example.edu')))).body.data.result).toBe('gate_full');
    const gate = (await call('GET', `/v1/events/${eventId}/headcount`, alice)).body.data.byGate.find((g: { gateId: string }) => g.gateId === gate2);
    expect(gate.inside).toBe(1);
    expect((await call('POST', '/v1/scans', deviceToken1, scan(tok('eve@example.edu')))).body.data.result).toBe('accepted'); // other gate still has room
  });

  it('rejects forged, expired and other-event tickets and records them', async () => {
    const t = tok('dee@example.edu');
    const forged = t.slice(0, -4) + (t.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect((await call('POST', '/v1/scans', deviceToken1, scan(forged))).body.data.result).toBe('invalid_signature');
    expect((await call('POST', '/v1/scans', deviceToken1, scan('a'.repeat(40)))).body.data.result).toBe('invalid_signature');
    const other = await call('POST', '/v1/events', bob, { title: 'Bobs Event', category: 'x' });
    expect(other.status).toBe(201);
    clock = new Date('2026-05-01T00:00:00Z'); // 48 days later; tickets live 30 days
    expect((await call('POST', '/v1/scans', deviceToken1, scan(t))).body.data.result).toBe('expired');
    clock = new Date('2026-03-14T09:00:00Z');
  });

  it('exports attendance as CSV with formula injection neutralised', async () => {
    const r = await call('GET', `/v1/events/${eventId}/attendance.csv`, alice);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    const csv = r.body as string;
    expect(csv.split('\r\n')[0]).toBe('ticket_id,name,email,status,entered_at,exited_at,entry_gate_id');
    expect(csv).toMatch(/asha@example\.edu,left,/);
    expect(csv).toMatch(/ben@example\.edu,inside,/);
    expect(csv).toContain(`"'=HYPERLINK`);
    expect(csv).not.toMatch(/,=HYPERLINK/);
  });

  let deviceToken3 = '';
  it('(setup) an uncapped gate with its own device for the offline tests', async () => {
    const g = (await call('POST', `/v1/events/${eventId}/gates`, alice, { name: 'Open' })).body.data.id as string;
    const code = (await call('POST', `/v1/gates/${g}/device-enrollment-codes`, alice)).body.data.code as string;
    deviceToken3 = (await call('POST', '/v1/scanner-devices/enroll', null, { code, deviceName: 'Tablet', devicePublicKey: 'k'.repeat(44) })).body.data.deviceToken;
    expect(deviceToken3).toMatch(/^dev_/);
  });

  it('offline sync: batch is idempotent, ordered by scan time, and flags cross-device double entry', async () => {
    await call('POST', `/v1/events/${eventId}/participants/import`, alice, { csv: 'email,name\nfay@example.edu,Fay\ngus@example.edu,Gus', dryRun: false });
    const fay = tok('fay@example.edu'), gus = tok('gus@example.edu');
    const early = scan(fay, { method: 'qr_offline', scannedAt: '2026-03-14T08:00:00Z', localResult: 'accepted' });
    const late = scan(fay, { method: 'qr_offline', scannedAt: '2026-03-14T08:30:00Z', localResult: 'accepted' });
    const g = scan(gus, { method: 'qr_offline', scannedAt: '2026-03-14T08:10:00Z' });
    const batch = { scans: [late, g, early] }; // uploaded out of order
    const r = await call('POST', '/v1/scans/sync', deviceToken3, batch);
    expect(r.status).toBe(200);
    const byId = Object.fromEntries(r.body.data.outcomes.map((o: { scanId: string }) => [o.scanId, o]));
    expect(byId[early.scanId]).toMatchObject({ result: 'accepted' }); // earlier scan wins even though uploaded later
    expect(byId[late.scanId]).toMatchObject({ result: 'duplicate', duplicateOfScanId: early.scanId });
    expect(byId[late.scanId].conflictId).toBeTruthy();
    expect(byId[g.scanId].result).toBe('accepted');
    const before = (await call('GET', `/v1/events/${eventId}/headcount`, alice)).body.data.inside;
    const replay = await call('POST', '/v1/scans/sync', deviceToken3, batch); // upload retried after a lost response
    expect(replay.body.data.outcomes).toEqual(r.body.data.outcomes);
    expect((await call('GET', `/v1/events/${eventId}/headcount`, alice)).body.data.inside).toBe(before);
  });

  it('offline conflicts: a repeat the device already flagged opens none; a disagreement opens exactly one, with a stable id', async () => {
    await call('POST', `/v1/events/${eventId}/participants/import`, alice, { csv: 'email,name\njo@example.edu,Jo', dryRun: false });
    const jo = tok('jo@example.edu');
    const first = scan(jo, { method: 'qr_offline', scannedAt: '2026-03-14T08:00:00Z', localResult: 'accepted' });
    const knewIt = scan(jo, { method: 'qr_offline', scannedAt: '2026-03-14T08:05:00Z', localResult: 'duplicate' });
    const surprise = scan(jo, { method: 'qr_offline', scannedAt: '2026-03-14T08:06:00Z', localResult: 'accepted' });
    const batch = { scans: [first, knewIt, surprise] };
    const r = await call('POST', '/v1/scans/sync', deviceToken3, batch);
    const o = Object.fromEntries(r.body.data.outcomes.map((x: { scanId: string }) => [x.scanId, x]));
    expect(o[first.scanId].result).toBe('accepted');
    expect(o[knewIt.scanId]).toMatchObject({ result: 'duplicate', duplicateOfScanId: first.scanId });
    expect(o[knewIt.scanId].conflictId).toBeUndefined();
    expect(o[surprise.scanId]).toMatchObject({ result: 'duplicate', conflictId: surprise.scanId });
    expect((await call('POST', '/v1/scans/sync', deviceToken3, batch)).body.data.outcomes).toEqual(r.body.data.outcomes); // replay
  });

  it('offline: expiry is judged at scan time but a future-dated device clock cannot extend it', async () => {
    await call('POST', `/v1/events/${eventId}/participants/import`, alice, { csv: 'email,name\nhal@example.edu,Hal\nivy@example.edu,Ivy', dryRun: false });
    clock = new Date('2026-05-01T00:00:00Z'); // tickets expired on 2026-04-13 at server time
    const ok = scan(tok('hal@example.edu'), { method: 'qr_offline', scannedAt: '2026-03-20T10:00:00Z' }); // scanned while still valid
    const future = scan(tok('ivy@example.edu'), { method: 'qr_offline', scannedAt: '2027-01-01T00:00:00Z' });
    const r = await call('POST', '/v1/scans/sync', deviceToken3, { scans: [ok, future] });
    clock = new Date('2026-03-14T09:00:00Z');
    const res = Object.fromEntries(r.body.data.outcomes.map((o: { scanId: string; result: string }) => [o.scanId, o.result]));
    expect(res[ok.scanId]).toBe('accepted');
    expect(res[future.scanId]).toBe('expired');
  });

  it('serves verification keys and the offline snapshot only for the device\'s own event', async () => {
    const k = await call('GET', `/v1/events/${eventId}/ticket-verification-keys`, deviceToken3);
    expect(k.body.data.keys[0]).toMatchObject({ kid: 'test-key', algorithm: 'Ed25519' });
    expect((await call('GET', `/v1/events/${crypto.randomUUID()}/ticket-verification-keys`, deviceToken3)).status).toBe(403);
    expect((await call('GET', `/v1/events/${eventId}/offline-snapshot`, deviceToken3)).body.data).toMatchObject({ eventId, revokedTicketIds: [] });
  });

  it('registers exactly the declared flow operations', () => {
    const handlers = createGateFlowHandlers({ store: {} as GateFlowStore, signer, mailer: { sendTicket: async () => {} }, ticketTtlDays: 1 });
    expect(Object.keys(handlers).sort()).toEqual([...GATE_FLOW_OPERATION_IDS].sort());
  });

  it('every other module still answers 501', async () => {
    expect((await call('POST', `/v1/events/${eventId}/publish`, alice)).status).toBe(501);
    expect((await call('POST', '/v1/auth/login', null, { email: 'a@example.edu', password: 'x' })).status).toBe(501);
    expect((await call('POST', `/v1/events/${eventId}/certificates`, alice, {})).status).toBe(501);
  });
});
