import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { createCognitoAuth } from '../../src/shared/aws/cognito-auth';
import { createOwnershipResolver } from '../../src/shared/aws/ownership';
import { createGateFlowHandlers } from '../../src/modules/gates/gate-flow';
import { createOrganizerHandlers, linkEventsToOrganizer } from '../../src/modules/organizers';
import type { LogoStorage } from '../../src/modules/organizers';
import { CLIENT, POOL, mintToken, testVerifier } from './helpers/jwt';
import { MemoryGateFlowStore } from './helpers/memory-store';
import { MemoryOrganizerStore } from './helpers/memory-organizer-store';
import { GateFlowStore } from '../../src/shared/aws/store';
import { OrganizerStore } from '../../src/shared/aws/organizer-store';
import { DDB_LOCAL_DIR, startDynamoLocal } from './helpers/ddb-local';

const sub = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
/** Every test runs on the in-memory stores, and also on real DynamoDB Local when DDB_LOCAL_DIR points at it. */
const backends = [
  { name: 'memory store', make: async () => {
    const events = new MemoryGateFlowStore();
    return { events: events.asStore(), orgs: new MemoryOrganizerStore().asStore(), stop: () => {}, setStatus: async (id: string, status: string) => { (await events.getEvent(id))!.status = status; } };
  } },
  ...(DDB_LOCAL_DIR ? [{ name: 'DynamoDB Local', make: async () => {
    const d = await startDynamoLocal();
    return {
      events: new GateFlowStore(d.doc, d.table), orgs: new OrganizerStore(d.doc, d.table), stop: d.stop,
      setStatus: async (id: string, status: string) => { await d.doc.send(new UpdateCommand({ TableName: d.table, Key: { PK: `EVENT#${id}`, SK: 'META' }, UpdateExpression: 'SET #s = :s', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':s': status } })); },
    };
  } }] : []),
];

const [ALICE, BOB, STU1, STU2, ADMIN] = [1, 2, 3, 4, 5].map(sub) as [string, string, string, string, string];
const token = (s: string, g: string[]) => mintToken({ sub: s, groups: g });
const T = { alice: token(ALICE, ['organizer']), bob: token(BOB, ['organizer']), s1: token(STU1, ['student']), s2: token(STU2, ['student']), admin: token(ADMIN, ['admin']) };

describe.each(backends)('organizers on $name', ({ make }) => {
  let app: FastifyInstance;
  let events: GateFlowStore;
  let orgs: OrganizerStore;
  let stop: () => void;
  let setStatus: (eventId: string, status: string) => Promise<void>;
  const clock = { now: new Date('2026-06-15T12:00:00Z') };
  /** Fake bucket: `objects` is what has really been PUT; presigned URLs are opaque strings here. */
  const objects = new Map<string, { sizeBytes: number; contentType: string }>();
  const logos: LogoStorage = {
    presignUpload: async (key, ct, size) => ({ url: `https://bucket.test/${key}?up&size=${size}`, headers: { 'content-type': ct } }),
    presignDownload: async (key) => `https://bucket.test/${key}?get`,
    head: async (key) => objects.get(key) ?? null,
  };

  async function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, tok: string | null, payload?: unknown) {
    const r = await app.inject({ method, url, headers: tok ? { authorization: `Bearer ${tok}` } : {}, payload: payload as object | undefined });
    return { status: r.statusCode, body: r.body.startsWith('{') ? r.json() : r.body };
  }
  const newOrg = async (tok: string, slug: string, name = slug) => (await call('POST', '/v1/organizers', tok, { name, slug, description: 'We build robots' })).body.data.id as string;

  beforeAll(async () => {
    const b = await make();
    events = b.events; orgs = b.orgs; stop = b.stop; setStatus = b.setStatus;
    const flow = createGateFlowHandlers({
      store: events, ticketTtlDays: 30, now: () => clock.now, mailer: { sendTicket: async () => {} },
      signer: { kid: 'k', publicKeyRaw: async () => new Uint8Array(), verificationKeys: async () => ({}), sign: async () => new Uint8Array() },
    });
    app = await buildApp({
      config: loadConfig({ COLLEGE_EMAIL_DOMAINS: 'example.edu', LOG_LEVEL: 'silent', RATE_LIMIT_MAX: '100000' }),
      auth: createCognitoAuth({ userPoolId: POOL, clientId: CLIENT, store: events, verifier: testVerifier() }),
      ownership: createOwnershipResolver(events, orgs),
      validateResponses: true,
      handlers: {
        ...flow,
        'events.create': linkEventsToOrganizer(flow['events.create']!, orgs),
        ...createOrganizerHandlers({ store: orgs, logos, now: () => clock.now, eventStatus: async (id) => (await events.getEvent(id))?.status ?? null }),
      },
    });
  });
  afterAll(async () => { await app.close(); stop(); });

  describe('organizer profile', () => {
    it('only an organizer can create; the owner comes from the token, and slugs are unique', async () => {
      expect((await call('POST', '/v1/organizers', null, { name: 'Robotics', slug: 'robotics' })).status).toBe(401);
      expect((await call('POST', '/v1/organizers', T.s1, { name: 'Robotics', slug: 'robotics' })).status).toBe(403);
      const r = await call('POST', '/v1/organizers', T.alice, { name: 'Robotics', slug: 'robotics', ownerSub: BOB });
      expect(r.status).toBe(201);
      expect(r.body.data).toMatchObject({ slug: 'robotics', verificationStatus: 'unverified', followerCount: 0, logoUrl: null });
      expect((await orgs.getOrganizer(r.body.data.id))!.ownerSub).toBe(ALICE);
      expect((await call('POST', '/v1/organizers', T.bob, { name: 'Other', slug: 'robotics' })).status).toBe(409);
    });

    it('is public to read, searchable, and "verifiedOnly=false" does not filter', async () => {
      await newOrg(T.alice, 'chess-club', 'Chess Club');
      const anon = await call('GET', '/v1/organizers?q=chess', null);
      expect(anon.status).toBe(200);
      expect(anon.body.data.map((o: { slug: string }) => o.slug)).toEqual(['chess-club']);
      expect((await call('GET', '/v1/organizers?verifiedOnly=false', null)).body.data.length).toBeGreaterThan(1);
      expect((await call('GET', '/v1/organizers?verifiedOnly=true', null)).body.data).toEqual([]);
      expect((await call('GET', `/v1/organizers/${crypto.randomUUID()}`, null)).status).toBe(404);
    });

    it('only the owner edits; admin, other organizers and students cannot; a PATCH without description keeps it', async () => {
      const id = await newOrg(T.alice, 'drama');
      const url = `/v1/organizers/${id}`;
      for (const t of [T.bob, T.admin, T.s1]) expect((await call('PATCH', url, t, { name: 'Hacked' })).status).toBe(403);
      expect((await call('PATCH', url, null, { name: 'x' })).status).toBe(401);
      const ok = await call('PATCH', url, T.alice, { name: 'Drama Society', verificationStatus: 'verified' });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ name: 'Drama Society', description: 'We build robots', verificationStatus: 'unverified' });
    });
  });

  describe('verification badge', () => {
    it('owner requests, only admin decides, once', async () => {
      const id = await newOrg(T.alice, 'badge-club');
      expect((await call('POST', `/v1/organizers/${id}/verification-requests`, T.bob, {})).status).toBe(403);
      expect((await call('POST', `/v1/organizers/${id}/verification-requests`, T.admin, {})).status).toBe(403);
      expect((await call('POST', `/v1/organizers/${id}/verification-requests`, T.alice, { note: 'hello' })).status).toBe(202);
      expect((await call('POST', `/v1/organizers/${id}/verification-requests`, T.alice, {})).status).toBe(202); // idempotent
      expect((await call('GET', `/v1/organizers/${id}`, null)).body.data.verificationStatus).toBe('pending');

      expect((await call('GET', '/v1/admin/organizer-verifications', T.alice)).status).toBe(403);
      const queue = (await call('GET', '/v1/admin/organizer-verifications', T.admin)).body.data as { id: string; subjectId: string }[];
      const mine = queue.filter((q) => q.subjectId === id);
      expect(mine).toHaveLength(1);
      const decide = (t: string, body: object) => call('POST', `/v1/admin/organizer-verifications/${mine[0]!.id}/decision`, t, body);
      expect((await decide(T.alice, { decision: 'approve' })).status).toBe(403);
      expect((await decide(T.admin, { decision: 'reject' })).status).toBe(400); // note required
      expect((await decide(T.admin, { decision: 'approve' })).status).toBe(200);
      expect((await decide(T.admin, { decision: 'reject', note: 'too late' })).status).toBe(409);
      expect((await call('GET', `/v1/organizers/${id}`, null)).body.data.verificationStatus).toBe('verified');
      expect((await call('POST', `/v1/organizers/${id}/verification-requests`, T.alice, {})).status).toBe(409);
      expect((await call('GET', '/v1/organizers?verifiedOnly=true', null)).body.data.map((o: { id: string }) => o.id)).toContain(id);
    });

    it('a rejected organizer can ask again', async () => {
      const id = await newOrg(T.alice, 'retry-club');
      await call('POST', `/v1/organizers/${id}/verification-requests`, T.alice, {});
      const q = (await call('GET', '/v1/admin/organizer-verifications', T.admin)).body.data.find((x: { subjectId: string }) => x.subjectId === id);
      expect((await call('POST', `/v1/admin/organizer-verifications/${q.id}/decision`, T.admin, { decision: 'reject', note: 'need evidence' })).status).toBe(200);
      expect((await call('POST', `/v1/organizers/${id}/verification-requests`, T.alice, {})).status).toBe(202);
      expect((await call('GET', `/v1/organizers/${id}`, null)).body.data.verificationStatus).toBe('pending');
    });
  });

  describe('logo upload', () => {
    it('enforces type and size, binds the upload to its organizer, and checks the object really arrived', async () => {
      const id = await newOrg(T.alice, 'logo-club');
      const other = await newOrg(T.bob, 'other-logo-club');
      const up = (t: string, b: object, o = id) => call('POST', `/v1/organizers/${o}/logo-upload-url`, t, b);
      expect((await up(T.alice, { contentType: 'image/gif', sizeBytes: 100 })).status).toBe(400);
      expect((await up(T.alice, { contentType: 'image/png', sizeBytes: 2_000_001 })).status).toBe(400);
      expect((await up(T.bob, { contentType: 'image/png', sizeBytes: 100 })).status).toBe(403);

      const r = await up(T.alice, { contentType: 'image/png', sizeBytes: 500 });
      expect(r.status).toBe(201);
      expect(r.body.data).toMatchObject({ method: 'PUT', headers: { 'content-type': 'image/png' } });
      const key = `logos/${id}/${r.body.data.uploadId}.png`;
      expect(r.body.data.url).toContain(key);

      const attach = (t: string, uploadId: string, o = id) => call('PATCH', `/v1/organizers/${o}`, t, { logoUploadId: uploadId });
      expect((await attach(T.alice, r.body.data.uploadId)).status).toBe(422); // nothing uploaded yet
      objects.set(key, { sizeBytes: 999, contentType: 'image/png' });
      expect((await attach(T.alice, r.body.data.uploadId)).status).toBe(422); // wrong size
      objects.set(key, { sizeBytes: 500, contentType: 'image/png' });
      const other2 = await up(T.bob, { contentType: 'image/png', sizeBytes: 500 }, other);
      expect((await attach(T.alice, other2.body.data.uploadId)).status).toBe(422); // someone else's upload
      const done = await attach(T.alice, r.body.data.uploadId);
      expect(done.status).toBe(200);
      expect(done.body.data.logoUrl).toBe(`https://bucket.test/${key}?get`);
      expect((await call('GET', `/v1/organizers/${id}`, null)).body.data.logoUrl).toBe(done.body.data.logoUrl);
    });
  });

  describe('following', () => {
    it('follow and unfollow are idempotent, counted once, and identity comes from the token', async () => {
      const id = await newOrg(T.alice, 'follow-club');
      expect((await call('PUT', `/v1/organizers/${id}/follow`, null)).status).toBe(401);
      expect((await call('PUT', `/v1/organizers/${crypto.randomUUID()}/follow`, T.s1)).status).toBe(404);
      const first = await call('PUT', `/v1/organizers/${id}/follow`, T.s1, { userId: STU2 });
      expect(first.status).toBe(200);
      expect(first.body.data).toMatchObject({ notifyEmail: true, notifyInApp: true, organizer: { id, followerCount: 1 } });
      const again = await call('PUT', `/v1/organizers/${id}/follow`, T.s1);
      expect(again.body.data.followedAt).toBe(first.body.data.followedAt);
      await call('PUT', `/v1/organizers/${id}/follow`, T.s2);
      expect((await call('GET', `/v1/organizers/${id}`, null)).body.data.followerCount).toBe(2);

      expect((await call('DELETE', `/v1/organizers/${id}/follow`, T.s1)).status).toBe(200);
      expect((await call('DELETE', `/v1/organizers/${id}/follow`, T.s1)).status).toBe(200);
      expect((await call('GET', `/v1/organizers/${id}`, null)).body.data.followerCount).toBe(1);
      expect((await call('GET', '/v1/users/me/following', T.s1)).body.data).toEqual([]);
    });

    it('stores per-follow notification preferences and lists what I follow', async () => {
      const id = await newOrg(T.alice, 'prefs-club');
      expect((await call('PATCH', `/v1/organizers/${id}/follow`, T.s1, { notifyEmail: false })).status).toBe(404);
      await call('PUT', `/v1/organizers/${id}/follow`, T.s1);
      const p = await call('PATCH', `/v1/organizers/${id}/follow`, T.s1, { notifyEmail: false });
      expect(p.body.data).toMatchObject({ notifyEmail: false, notifyInApp: true });
      const mine = (await call('GET', '/v1/users/me/following', T.s1)).body.data;
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ organizer: { id }, notifyEmail: false, notifyInApp: true });
      expect((await call('GET', '/v1/users/me/following', T.s2)).body.data.map((f: { organizer: { id: string } }) => f.organizer.id)).not.toContain(id);
    });

    it('follower list and stats are for the owner (or admin); no email ever appears', async () => {
      const id = await newOrg(T.alice, 'private-club');
      await call('PUT', `/v1/organizers/${id}/follow`, T.s1);
      for (const t of [T.s1, T.s2, T.bob]) {
        expect((await call('GET', `/v1/organizers/${id}/followers`, t)).status).toBe(403);
        expect((await call('GET', `/v1/organizers/${id}/follower-stats`, t)).status).toBe(403);
      }
      const list = await call('GET', `/v1/organizers/${id}/followers`, T.alice);
      expect(list.status).toBe(200);
      expect(list.body.data).toEqual([{ userId: STU1, displayName: `Student ${STU1.slice(0, 8)}`, followedAt: expect.any(String) }]);
      expect(JSON.stringify(list.body)).not.toContain('@');
      expect((await call('GET', `/v1/organizers/${id}/followers`, T.admin)).status).toBe(200);

      await call('PUT', `/v1/organizers/${id}/follow`, T.s2);
      await call('DELETE', `/v1/organizers/${id}/follow`, T.s2);
      expect((await call('GET', `/v1/organizers/${id}/follower-stats`, T.alice)).body.data).toEqual({ total: 1, gainedLast30Days: 2, lostLast30Days: 1 });
    });
  });

  describe('public events page', () => {
    const make = (tok: string, body: object) => call('POST', '/v1/events', tok, { title: 'Some event', category: 'tech', ...body });
    const publish = (eventId: string) => setStatus(eventId, 'published');

    it('links an event to its organizer, hides drafts, and splits upcoming from past', async () => {
      const id = await newOrg(T.bob, 'events-club');
      expect((await make(T.bob, { organizerId: crypto.randomUUID() })).status).toBe(403);
      expect((await make(T.alice, { organizerId: id })).status).toBe(403); // not Alice's organizer
      const future = await make(T.bob, { organizerId: id, title: 'Hack night', startsAt: '2026-07-01T10:00:00Z', endsAt: '2026-07-01T12:00:00Z', venueName: 'Lab' });
      const past = await make(T.bob, { organizerId: id, title: 'Old talk', startsAt: '2026-05-01T10:00:00Z', endsAt: '2026-05-01T12:00:00Z' });
      const draft = await make(T.bob, { organizerId: id, title: 'Secret plan', startsAt: '2026-08-01T10:00:00Z' });
      expect(future.body.data).toMatchObject({ organizerId: id, startsAt: '2026-07-01T10:00:00Z' });
      await publish(future.body.data.id); await publish(past.body.data.id);

      const page = await call('GET', `/v1/organizers/${id}/events`, null);
      expect(page.status).toBe(200);
      expect(page.body.data.upcoming.map((e: { title: string }) => e.title)).toEqual(['Hack night']);
      expect(page.body.data.past.map((e: { title: string }) => e.title)).toEqual(['Old talk']);
      expect(JSON.stringify(page.body)).not.toContain(draft.body.data.id);
      expect((await call('GET', `/v1/organizers/${crypto.randomUUID()}/events`, null)).status).toBe(404);
    });

    it('lists my organizers for an organizer only', async () => {
      expect((await call('GET', '/v1/users/me/organizers', T.s1)).status).toBe(403);
      const mine = (await call('GET', '/v1/users/me/organizers', T.bob)).body.data as { slug: string }[];
      expect(mine.map((o) => o.slug)).toContain('events-club');
      expect(mine.map((o) => o.slug)).not.toContain('robotics');
    });
  });
});
