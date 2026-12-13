import 'fake-indexeddb/auto';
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

/** A Cognito sub from the deployed pool: not an RFC 4122 UUID. */
export const SUB = '392e2468-f041-7027-01b6-898da6f890ff';
export const OTHER_SUB = '11111111-1111-4111-8111-111111111111';

/** The real Fastify app on a real port; only the store is in memory and the mailer captures tickets instead of calling SES. */
export async function startServer() {
  const signerKey = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', signerKey.publicKey));
  const verifyKey = await crypto.subtle.importKey('raw', raw, 'Ed25519', true, ['verify']);
  const memory = new MemoryGateFlowStore();
  const store = memory.asStore();
  const sent: { to: string; ticketId: string; qrToken: string }[] = [];
  const app = await buildApp({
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
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/`;
  const webAs = (sub = SUB, groups = ['organizer']) => gateFlowApi(createApiClient({ baseUrl: base, getToken: () => mintToken({ sub, groups }) }));
  return { base, sent, memory, webAs, stop: () => app.close() };
}
export type Server = Awaited<ReturnType<typeof startServer>>;

/** A phone's network that tests can switch: up, down, hung (never answers), or lossy (the server acts but the answer is lost). */
export function makeNet() {
  const net = { mode: 'up' as 'up' | 'down' | 'hang' | 'lose-response', calls: [] as string[] };
  const fetchImpl = (async (url: URL | string, init?: RequestInit) => {
    net.calls.push(`${init?.method ?? 'GET'} ${new URL(String(url)).pathname}`);
    if (net.mode === 'down') throw new TypeError('network down');
    if (net.mode === 'hang') return new Promise<Response>((_, reject) => { init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))); });
    const res = await fetch(url, init);
    if (net.mode === 'lose-response') throw new TypeError('connection reset');
    return res;
  }) as typeof fetch;
  return { net, fetch: fetchImpl };
}

let dbN = 0;
/** Creates an event, gates and ticketed participants through the web client, as an organiser would. */
export async function newEvent(s: Server, emails: string[], gateNames = ['Main', 'Side'], gateCapacity?: number) {
  const web = s.webAs();
  const event = await web.createEvent({ title: `Event ${dbN}`, category: 'test' });
  const gates = [];
  for (const name of gateNames) gates.push(await web.createGate(event.id, { name, ...(gateCapacity ? { capacity: gateCapacity } : {}) }));
  const before = s.sent.length;
  await web.importParticipants(event.id, `email,name\n${emails.map((e) => `${e},${e.split('@')[0]}`).join('\n')}\n`, false);
  const tokens: Record<string, string> = {};
  for (const m of s.sent.slice(before)) tokens[m.to] = m.qrToken;
  const people = await web.listParticipants(event.id);
  const ticketIds: Record<string, string> = Object.fromEntries(people.map((p) => [p.email, p.userId]));
  return { web, event, gates, tokens, ticketIds };
}

/** Enrols a phone at a gate: its own network switch, queue, ledger and engine, exactly as the scanner app builds them. */
export async function newPhone(s: Server, web: ReturnType<Server['webAs']>, eventId: string, gateId: string, timeouts = { scanMs: 4000, syncMs: 20_000, readMs: 10_000 }) {
  const code = (await web.createEnrollmentCode(gateId)).code;
  const device = await enrollDevice(s.base, { code, deviceName: 'phone', devicePublicKey: await generateDevicePublicKey() });
  const { net, fetch: phoneFetch } = makeNet();
  const api = createScannerApi(s.base, () => device.deviceToken, phoneFetch, timeouts);
  const db = await openScannerDb(`phone-${dbN++}`);
  const queue = new IdbScanQueue(db);
  // What the phone holds between refreshes: signing keys and the revocation list, replaced by refresh() exactly as the scanner app does on each sync.
  const held = { keys: {} as Record<string, CryptoKey>, revoked: new Set<string>() };
  const refresh = async () => {
    const snap = await api.fetchSnapshot(eventId);
    held.keys = await importKeys(snap.keys);
    held.revoked = new Set(snap.revokedTicketIds);
    return snap;
  };
  await refresh();
  const engine = new ScanEngine({ api, queue, ledger: new IdbLedger(db), eventId, keys: () => held.keys, revoked: () => held.revoked });
  return { net, api, queue, engine, device, refresh };
}
