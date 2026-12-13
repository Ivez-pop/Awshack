import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { buildApp } from '../../../backend/src/app';
import { loadConfig } from '../../../backend/src/config';
import { createGateFlowHandlers } from '../../../backend/src/modules/gates/gate-flow';
import { createCognitoAuth } from '../../../backend/src/shared/aws/cognito-auth';
import { createOwnershipResolver } from '../../../backend/src/shared/aws/ownership';
import { CLIENT, POOL, mintToken, testVerifier } from '../../../backend/tests/api/helpers/jwt';
import { MemoryGateFlowStore } from '../../../backend/tests/api/helpers/memory-store';
import { createApiClient } from '../../web/src/api/client';
import { gateFlowApi } from '../../web/src/api/gate-flow';
import { createScannerApi, enrollDevice } from '../../scanner/src/lib/api';
import { generateDevicePublicKey } from '../../scanner/src/lib/device-key';
import { importKeys, ScanEngine } from '../../scanner/src/lib/engine';
import { openScannerDb } from '../../scanner/src/lib/idb';
import { IdbLedger, IdbScanQueue } from '../../scanner/src/lib/queue';

// The real web and scanner client code talks over HTTP to the real Fastify app (real routing, Cognito token check, validation,
// ownership, and response validation). Only the store is in memory and the mailer captures the ticket instead of calling SES.
// Sub from the deployed pool: not an RFC 4122 UUID, so the whole flow also proves such ids work end to end.
const SUB = '392e2468-f041-7027-01b6-898da6f890ff';
const EMAIL = 'yuvrajdey@gmail.com';

describe('web + scanner clients against the real API', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let base = '';
  const sent: { to: string; ticketId: string; qrToken: string }[] = [];
  let signerKey: CryptoKeyPair;

  const web = () => gateFlowApi(createApiClient({ baseUrl: base, getToken: () => mintToken({ sub: SUB, groups: ['organizer'] }) }));
  const ids: { event?: string; gate?: string; code?: string; ticket?: string; deviceToken?: string } = {};

  beforeAll(async () => {
    signerKey = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', signerKey.publicKey));
    const verifyKey = await crypto.subtle.importKey('raw', raw, 'Ed25519', true, ['verify']);
    const store = new MemoryGateFlowStore().asStore();
    app = await buildApp({
      config: loadConfig({ COLLEGE_EMAIL_DOMAINS: 'example.edu', LOG_LEVEL: 'silent', RATE_LIMIT_MAX: '100000' }),
      auth: createCognitoAuth({ userPoolId: POOL, clientId: CLIENT, store, verifier: testVerifier() }),
      ownership: createOwnershipResolver(store),
      validateResponses: true,
      handlers: createGateFlowHandlers({
        store, ticketTtlDays: 30,
        signer: {
          kid: 'test-key', publicKeyRaw: async () => raw, verificationKeys: async () => ({ 'test-key': verifyKey }),
          sign: async (d) => new Uint8Array(await crypto.subtle.sign('Ed25519', signerKey.privateKey, d as Uint8Array<ArrayBuffer>)),
        },
        mailer: { sendTicket: async (m) => { sent.push(m); } },
      }),
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/`;
  }, 30_000);
  afterAll(async () => { await app?.close(); });

  it('web: create event (organizerId is the token sub)', async () => {
    const e = await web().createEvent({ title: 'Demo Day', category: 'tech' });
    expect(e.organizerId).toBe(SUB);
    ids.event = e.id;
  });
  it('web: create gate, then list gates', async () => {
    const g = await web().createGate(ids.event!, { name: 'Main gate', capacity: 50 });
    ids.gate = g.id;
    const list = await web().listGates(ids.event!);
    expect(list.map((x) => x.id)).toEqual([g.id]);
    expect(list[0]).toMatchObject({ name: 'Main gate', capacity: 50, status: 'open' });
  });
  it('web: import dry run sends nothing, real import issues one ticket and mails it', async () => {
    const csv = `email,name\n${EMAIL},Yuvraj Dey\nnot-an-email,Bad Row\n`;
    const dry = await web().importParticipants(ids.event!, csv, true);
    expect(dry).toMatchObject({ accepted: 1, rejected: 1 });
    expect(sent).toHaveLength(0);
    const real = await web().importParticipants(ids.event!, csv, false);
    expect(real).toMatchObject({ accepted: 1, ticketsIssued: 1, emailsSent: 1, emailsFailed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(EMAIL);
  });
  it('web: list participants, headcount starts at zero, enrolment code', async () => {
    const people = await web().listParticipants(ids.event!);
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ email: EMAIL, displayName: 'Yuvraj Dey', status: 'issued' });
    ids.ticket = people[0]!.userId;
    expect(await web().headcount(ids.event!)).toMatchObject({ inside: 0, totalEntries: 0 });
    const c = await web().createEnrollmentCode(ids.gate!);
    expect(c.code).toMatch(/^[A-Z0-9]{10}$/);
    ids.code = c.code;
  });
  it('scanner: enrol with the code (single use), fetch keys, scan twice', async () => {
    const device = await enrollDevice(base, { code: ids.code!, deviceName: 'test phone', devicePublicKey: await generateDevicePublicKey() });
    expect(device).toMatchObject({ gateId: ids.gate, eventId: ids.event });
    ids.deviceToken = device.deviceToken;
    await expect(enrollDevice(base, { code: ids.code!, deviceName: 'again', devicePublicKey: await generateDevicePublicKey() })).rejects.toThrow(/invalid, expired or already used/);

    const api = createScannerApi(base, () => ids.deviceToken!);
    const keys = await api.fetchKeys(ids.event!);
    expect(keys.map((k) => k.kid)).toEqual(['test-key']);
    const cryptoKeys = await importKeys(keys);

    const db = await openScannerDb('flow-test');
    const engine = new ScanEngine({ api, queue: new IdbScanQueue(db), ledger: new IdbLedger(db), eventId: ids.event!, keys: () => cryptoKeys });
    const qr = sent[0]!.qrToken;
    expect(await engine.scan(qr, 'entry')).toMatchObject({ result: 'accepted', source: 'server', queued: false });
    expect(await engine.scan(qr, 'entry')).toMatchObject({ result: 'duplicate', source: 'server', queued: false });
  });
  it('web: headcount and participant status reflect the scan', async () => {
    expect(await web().headcount(ids.event!)).toMatchObject({ inside: 1, totalEntries: 1, totalExits: 0 });
    expect((await web().listParticipants(ids.event!))[0]!.status).toBe('inside');
  });
  it('scanner: an offline scan queued on the device is synced and judged by the server', async () => {
    const api = createScannerApi(base, () => ids.deviceToken!);
    const cryptoKeys = await importKeys(await api.fetchKeys(ids.event!));
    const db = await openScannerDb('flow-test-offline');
    const queue = new IdbScanQueue(db);
    const down = { ...api, submitScan: async () => { throw new (await import('../../scanner/src/lib/api')).ScannerApiError(0, 'offline'); } };
    const engine = new ScanEngine({ api: down, queue, ledger: new IdbLedger(db), eventId: ids.event!, keys: () => cryptoKeys });
    const offline = await engine.scan(sent[0]!.qrToken, 'exit');
    expect(offline).toMatchObject({ result: 'not_admitted', source: 'local', queued: true });
    const r = await new ScanEngine({ api, queue, ledger: new IdbLedger(db), eventId: ids.event!, keys: () => cryptoKeys }).sync();
    expect(r).toMatchObject({ sent: 1, dropped: 0, offline: false });
    expect(await queue.count()).toBe(0);
  });
  it('web: attendance CSV downloads as text with a header and the participant, and reflects earlier scans', async () => {
    const csv = await web().attendanceCsv(ids.event!);
    const [header, ...rows] = csv.split('\r\n').filter(Boolean);
    expect(header).toBe('ticket_id,name,email,status,entered_at,exited_at,entry_gate_id');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain(`${EMAIL},left,`); // the previous test synced an exit
  });
  it('other organisers cannot read this event; clients surface the API error', async () => {
    const other = gateFlowApi(createApiClient({ baseUrl: base, getToken: () => mintToken({ sub: '11111111-1111-4111-8111-111111111111', groups: ['organizer'] }) }));
    await expect(other.listGates(ids.event!)).rejects.toMatchObject({ status: 403 });
    await expect(other.attendanceCsv(ids.event!)).rejects.toMatchObject({ status: 403 });
  });
});
