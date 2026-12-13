import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../../../src/config';
import { importEd25519PublicKey } from '../../../src/shared';
import type { CryptoKey } from '../../../src/shared';
import { buildApp } from '../../../src/app';
import { DEVICE_TOKEN_PREFIX, createCognitoAuth } from '../../../src/shared/aws/cognito-auth';
import { createOwnershipResolver } from '../../../src/shared/aws/ownership';
import { GateFlowStore, sha256Hex } from '../../../src/shared/aws/store';
import { createGateFlowHandlers } from '../../../src/modules/gates/gate-flow';
import { createEventsHandlers } from '../../../src/modules/events/events-flow';
import { DDB_LOCAL_DIR, startDynamoLocal } from './ddb-local';
import { CLIENT, POOL, mintToken, testVerifier } from './jwt';
import { MemoryGateFlowStore } from './memory-store';

/** Cognito subs: ALICE is a real-style sub (not an RFC 4122 UUID). */
export const ALICE = '392e2468-f041-7027-01b6-898da6f890ff';
export const BOB = '22222222-2222-4222-8222-222222222222';
const STUDENT = '33333333-3333-4333-8333-333333333333';

export interface Flow {
  app: FastifyInstance;
  store: GateFlowStore;
  sent: { to: string; ticketId: string; eventTitle: string; qrToken: string }[];
  alice: string; bob: string; student: string;
  clock: { now: Date };
  call(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, token: string | null, payload?: unknown): Promise<{ status: number; body: any; headers: Record<string, unknown> }>;
  tok(email: string): string;
  scan(qrToken: string, over?: Record<string, unknown>): { scanId: string } & Record<string, unknown>;
  /** event + two gates + participants, all created through the API as the organiser `alice`. */
  seed(emails: string[], gates?: { name: string; capacity?: number }[]): Promise<{ eventId: string; gateIds: string[]; ticketIds: Record<string, string> }>;
  /** Enrols a scanner device on a gate through the API and returns its credential. */
  device(gateId: string): Promise<string>;
  stop(): Promise<void>;
}

async function start(makeStore: () => Promise<{ store: GateFlowStore; stop: () => void }>): Promise<Flow> {
  const { store, stop: stopStore } = await makeStore();
  const kp = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as unknown as { publicKey: CryptoKey; privateKey: CryptoKey };
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const keys = { 'test-key': await importEd25519PublicKey(raw) };
  const clock = { now: new Date('2026-03-14T09:00:00Z') };
  const sent: Flow['sent'] = [];
  const app = await buildApp({
    config: loadConfig({ COLLEGE_EMAIL_DOMAINS: 'example.edu', LOG_LEVEL: process.env.TEST_LOG ?? 'silent', RATE_LIMIT_MAX: '100000' }),
    auth: createCognitoAuth({ userPoolId: POOL, clientId: CLIENT, store, verifier: testVerifier() }),
    ownership: createOwnershipResolver(store),
    validateResponses: true,
    handlers: {
      ...createEventsHandlers({ store, now: () => clock.now, assets: { bucket: 'posters', region: 'eu-west-1', creds: () => ({ accessKeyId: 'AKIDTEST', secretAccessKey: 'secret' }) } }),
      ...createGateFlowHandlers({
      store, ticketTtlDays: 30, now: () => clock.now,
      signer: {
        kid: 'test-key', publicKeyRaw: async () => raw, verificationKeys: async () => keys,
        sign: async (d) => new Uint8Array(await crypto.subtle.sign('Ed25519', kp.privateKey, d as Uint8Array<ArrayBuffer>)),
      },
      mailer: { sendTicket: async (m) => { sent.push(m); } },
      }),
    },
  });
  const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
  const f: Flow = {
    app, store, sent, clock,
    alice: mintToken({ sub: ALICE, groups: ['organizer'] }), bob: mintToken({ sub: BOB, groups: ['organizer'] }), student: mintToken({ sub: STUDENT, groups: ['student'] }),
    async call(method, url, token, payload) {
      const r = await app.inject({ method, url, headers: token ? bearer(token) : {}, payload: payload as object | undefined });
      return { status: r.statusCode, body: r.body.startsWith('{') ? r.json() : r.body, headers: r.headers };
    },
    tok: (email) => sent.filter((m) => m.to === email).at(-1)!.qrToken,
    scan: (qrToken, over = {}) => ({ scanId: crypto.randomUUID(), qrToken, direction: 'entry', method: 'qr_online', scannedAt: clock.now.toISOString(), ...over }) as { scanId: string } & Record<string, unknown>,
    async seed(emails, gates = [{ name: 'Main' }, { name: 'Side' }]) {
      const ev = await f.call('POST', '/v1/events', f.alice, { title: 'Phase One', category: 'tech' });
      const eventId = ev.body.data.id as string;
      const gateIds: string[] = [];
      for (const g of gates) gateIds.push((await f.call('POST', `/v1/events/${eventId}/gates`, f.alice, g)).body.data.id);
      await f.call('POST', `/v1/events/${eventId}/participants/import`, f.alice, { csv: `email,name\n${emails.map((e) => `${e},${e.split('@')[0]}`).join('\n')}`, dryRun: false });
      const people = (await f.call('GET', `/v1/events/${eventId}/participants`, f.alice)).body.data as { userId: string; email: string }[];
      return { eventId, gateIds, ticketIds: Object.fromEntries(people.map((p) => [p.email, p.userId])) };
    },
    async device(gateId) {
      // Straight to the store: the public enrol route is rate limited (10/min) and its flow is covered by gate-flow.test.ts.
      const eventId = (await store.getGateEventId(gateId))!;
      const token = DEVICE_TOKEN_PREFIX + randomBytes(32).toString('base64url');
      await store.createDevice({ eventId, gateId, name: 'Phone', publicKey: 'k'.repeat(44) }, sha256Hex(token));
      return token;
    },
    async stop() { await app.close(); stopStore(); },
  };
  return f;
}

/** Every route test runs on the in-memory store, and also on real DynamoDB Local when DDB_LOCAL_DIR points at it. */
export const backends: { name: string; start: () => Promise<Flow> }[] = [
  { name: 'memory store', start: () => start(async () => ({ store: new MemoryGateFlowStore().asStore(), stop: () => {} })) },
  ...(DDB_LOCAL_DIR ? [{
    name: 'DynamoDB Local',
    start: () => start(async () => { const d = await startDynamoLocal(); return { store: new GateFlowStore(d.doc, d.table), stop: d.stop }; }),
  }] : []),
];
