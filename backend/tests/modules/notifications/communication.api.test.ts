import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../../src/app';
import { loadConfig } from '../../../src/config';
import { CommsAccess, InboxService, NotificationWorker, RoomsService, createNotificationHandlers } from '../../../src/modules/notifications';
import type { AuthProvider } from '../../../src/middleware/auth';
import { EventAccess } from '../../../src/shared/event-access';
import type { Principal, Role } from '../../../src/shared/types';
import { createFixture } from '../analytics/fixture';
import { FakeEmail, setupCommunication } from './setup';

type Fx = Awaited<ReturnType<typeof createFixture>>;
let fx: Fx;
let e5: string;
let app: FastifyInstance;

const headerAuth: AuthProvider = {
  authenticate: async (req) => {
    const raw = req.headers['x-test-principal'];
    return typeof raw === 'string' ? (JSON.parse(raw) as Principal) : null;
  },
};
const as = (sub: string, ...roles: Role[]) => ({ 'x-test-principal': JSON.stringify({ kind: 'user', userId: sub, roles }) });
const org1 = () => as('sub-org1', 'organizer');
const org2 = () => as('sub-org2', 'organizer');
const admin = () => as('sub-admin', 'admin');
const fac = () => as('sub-fac', 'faculty');
const st = (n: number) => as(`sub-s${n}`, 'student');

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const call = async (method: Method, url: string, headers?: Record<string, string>, payload?: unknown) => {
  const r = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
  const json = r.body ? r.json() : {};
  return { status: r.statusCode, data: json.data, page: json.page, error: json.error };
};

beforeAll(async () => {
  fx = await createFixture();
  ({ e5 } = await setupCommunication(fx));
  const worker = new NotificationWorker(fx.db, new FakeEmail());
  app = await buildApp({
    config: loadConfig({ COLLEGE_EMAIL_DOMAINS: 'example.edu', LOG_LEVEL: 'silent', RATE_LIMIT_MAX: '10000' }),
    auth: headerAuth, validateResponses: true,
    handlers: createNotificationHandlers(new InboxService(fx.db, new EventAccess(fx.db)), new RoomsService(fx.db, new CommsAccess(fx.db), worker)),
  });
}, 60_000);
afterAll(async () => { await app.close(); await fx.close(); });

describe('announcements', () => {
  it('an organizer publishes; registrants are notified at once; another organizer, students and faculty cannot create', async () => {
    const r = await call('POST', `/v1/events/${fx.e.e2}/announcements`, org1(), { title: 'Bring your laptop', body: 'Charging points at the back.' });
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ status: 'published', pinned: false, notifyRegistrants: true, eventId: fx.e.e2 });
    const inbox = await call('GET', '/v1/notifications', st(2));
    expect(inbox.data.map((n: { title: string }) => n.title)).toContain('Future Fair: Bring your laptop');
    expect((await call('GET', '/v1/notifications', st(4))).data).toEqual([]); // not registered for E2

    expect((await call('POST', `/v1/events/${fx.e.e2}/announcements`, org2(), { title: 'x', body: 'y' })).status).toBe(404);
    expect((await call('POST', `/v1/events/${fx.e.e2}/announcements`, st(1), { title: 'x', body: 'y' })).status).toBe(403);
    expect((await call('POST', `/v1/events/${fx.e.e2}/announcements`, fac(), { title: 'x', body: 'y' })).status).toBe(403);
    expect((await call('POST', `/v1/events/${fx.e.e2}/announcements`, undefined, { title: 'x', body: 'y' })).status).toBe(401);
  });

  it('drafts are private to the organizers; publishing twice notifies once', async () => {
    const d = (await call('POST', `/v1/events/${fx.e.e2}/announcements`, org1(), { title: 'Draft notice', body: 'Not yet.', publish: false })).data;
    expect(d.status).toBe('draft');
    const titles = async (h?: Record<string, string>, q = '') =>
      (await call('GET', `/v1/events/${fx.e.e2}/announcements${q}`, h)).data.map((a: { title: string }) => a.title);
    expect(await titles()).not.toContain('Draft notice');
    expect(await titles(st(1))).not.toContain('Draft notice');
    expect(await titles(st(1), '?status=draft')).toEqual([]);
    expect(await titles(org1(), '?status=draft')).toEqual(['Draft notice']);

    expect((await call('POST', `/v1/announcements/${d.id}/publish`, org1())).data.status).toBe('published');
    expect((await call('POST', `/v1/announcements/${d.id}/publish`, org1())).status).toBe(200);
    const n = await fx.pg.query(`SELECT count(*)::int AS c FROM notifications WHERE dedupe_key = $1`, [`announcement.published:${d.id}`]);
    expect(n.rows[0]).toEqual({ c: 3 }); // confirmed s1, s2, s3, each once; waitlisted and cancelled are not notified
    expect(await titles()).toContain('Draft notice');
  });

  it('edits, pins (pinned first), unpins and deletes; only the event\'s organizers may', async () => {
    const a = (await call('POST', `/v1/events/${fx.e.e2}/announcements`, org1(), { title: 'Pin me', body: 'Important', notifyRegistrants: false })).data;
    expect((await call('PATCH', `/v1/announcements/${a.id}`, org2(), { title: 'Hijack' })).status).toBe(404);
    expect((await call('PUT', `/v1/announcements/${a.id}/pin`, st(1))).status).toBe(403);
    expect((await call('PATCH', `/v1/announcements/${a.id}`, org1(), {})).status).toBe(400);
    expect((await call('PATCH', `/v1/announcements/${a.id}`, org1(), { title: 'Pinned notice' })).data.title).toBe('Pinned notice');
    expect((await call('PUT', `/v1/announcements/${a.id}/pin`, org1())).data.pinned).toBe(true);
    const list = (await call('GET', `/v1/events/${fx.e.e2}/announcements`)).data;
    expect(list[0].title).toBe('Pinned notice');
    expect((await call('GET', `/v1/events/${fx.e.e2}/announcements?pinned=true`)).data).toHaveLength(1);
    expect((await call('DELETE', `/v1/announcements/${a.id}/pin`, org1())).data.pinned).toBe(false);
    expect((await call('DELETE', `/v1/announcements/${a.id}`, org1())).status).toBe(200);
    expect((await call('GET', `/v1/events/${fx.e.e2}/announcements`)).data.map((x: { id: string }) => x.id)).not.toContain(a.id);
    expect((await call('PATCH', `/v1/announcements/${a.id}`, org1(), { title: 'Back?' })).status).toBe(404);
  });

  it('pages with a cursor; rejects a forged cursor; hides announcements of draft events from the public', async () => {
    const p1 = await call('GET', `/v1/events/${fx.e.e2}/announcements?limit=1`);
    expect(p1.data).toHaveLength(1);
    const p2 = await call('GET', `/v1/events/${fx.e.e2}/announcements?limit=1&cursor=${p1.page.nextCursor}`);
    expect(p2.data[0].id).not.toBe(p1.data[0].id);
    expect((await call('GET', `/v1/events/${fx.e.e2}/announcements?cursor=bogus`)).status).toBe(400);
    expect((await call('GET', `/v1/events/${e5}/announcements`)).status).toBe(404);
    expect((await call('GET', `/v1/events/${e5}/announcements`, st(1))).status).toBe(404);
    expect((await call('GET', `/v1/events/${e5}/announcements`, org1())).status).toBe(200);
  });
});

describe('preferences over HTTP', () => {
  it('validates input and refuses to disable mandatory notifications', async () => {
    expect((await call('PUT', '/v1/users/me/notification-preferences', st(1), { preferences: [{ category: 'registration', channel: 'email', enabled: false }] })).status).toBe(422);
    expect((await call('PUT', '/v1/users/me/notification-preferences', st(1), {
      preferences: [{ category: 'announcement', channel: 'email', enabled: false }, { category: 'announcement', channel: 'email', enabled: true }],
    })).status).toBe(400);
    expect((await call('PUT', '/v1/users/me/notification-preferences', st(1), { preferences: [{ category: 'nope', channel: 'email', enabled: false }] })).status).toBe(400);
    expect((await call('GET', '/v1/users/me/notification-preferences')).status).toBe(401);
    const ok = await call('PATCH', `/v1/organizers/${fx.org1}/follow`, st(2), { notifyInApp: false });
    expect(ok.data).toMatchObject({ notifyInApp: false, notifyEmail: true });
  });
});

describe('chat', () => {
  let msgId: string;
  it('registrants and organizers post; outsiders cannot see the room; faculty may read only', async () => {
    const m = await call('POST', `/v1/events/${fx.e.e2}/chat/messages`, st(1), { body: 'Hello everyone' });
    expect(m.status).toBe(201);
    expect(m.data).toMatchObject({ userId: fx.u.s1, displayName: 'Student One', body: 'Hello everyone', status: 'visible' });
    msgId = m.data.id;
    expect((await call('POST', `/v1/events/${fx.e.e2}/chat/messages`, org1(), { body: 'Welcome!' })).status).toBe(201);
    expect((await call('GET', `/v1/events/${fx.e.e2}/chat/messages`, st(2))).data.map((x: { body: string }) => x.body)).toEqual(['Welcome!', 'Hello everyone']);
    expect((await call('GET', `/v1/events/${fx.e.e2}/chat/messages`, fac())).status).toBe(200);
    expect((await call('POST', `/v1/events/${fx.e.e2}/chat/messages`, fac(), { body: 'hi' })).status).toBe(403);
    for (const h of [st(4), st(5), st(6), org2()]) { // not registered / cancelled / waitlisted / other organizer
      expect((await call('GET', `/v1/events/${fx.e.e2}/chat/messages`, h)).status).toBe(404);
      expect((await call('POST', `/v1/events/${fx.e.e2}/chat/messages`, h, { body: 'let me in' })).status).toBe(404);
    }
    expect((await call('POST', `/v1/events/${fx.e.e1}/chat/messages`, st(1), { body: 'too late' })).status).toBe(409); // completed
    expect((await call('POST', `/v1/events/${fx.e.e2}/chat/messages`, st(1), { body: '   ' })).status).toBe(400);
  });

  it('polls for new messages with `after`', async () => {
    const all = (await call('GET', `/v1/events/${fx.e.e2}/chat/messages`, st(1))).data;
    const since = all[all.length - 1].createdAt;
    const newer = (await call('GET', `/v1/events/${fx.e.e2}/chat/messages?after=${encodeURIComponent(since)}`, st(1))).data;
    expect(newer.map((x: { body: string }) => x.body)).toEqual(['Welcome!']);
  });

  it('reports go to the admin queue once; moderators hide; authors delete; muted users cannot post', async () => {
    expect((await call('POST', `/v1/chat/messages/${msgId}/reports`, st(2), { reason: 'Spam link' })).status).toBe(202);
    expect((await call('POST', `/v1/chat/messages/${msgId}/reports`, st(2), { reason: 'Spam link again' })).status).toBe(202);
    expect((await fx.pg.query(`SELECT count(*)::int AS c FROM reports WHERE target_type = 'chat_message' AND target_id = $1`, [msgId])).rows[0]).toEqual({ c: 1 });
    expect((await call('POST', `/v1/chat/messages/${msgId}/reports`, st(4), { reason: 'Spam link' })).status).toBe(404);

    expect((await call('POST', `/v1/chat/messages/${msgId}/hide`, st(2))).status).toBe(403);
    expect((await call('POST', `/v1/chat/messages/${msgId}/hide`, org2())).status).toBe(404);
    expect((await call('POST', `/v1/chat/messages/${msgId}/hide`, org1())).status).toBe(200);
    const seen = async (h: Record<string, string>) => (await call('GET', `/v1/events/${fx.e.e2}/chat/messages`, h)).data.find((x: { id: string }) => x.id === msgId);
    expect(await seen(st(2))).toMatchObject({ status: 'hidden', body: '' });
    expect(await seen(org1())).toMatchObject({ status: 'hidden', body: 'Hello everyone' });

    const own = (await call('POST', `/v1/events/${fx.e.e2}/chat/messages`, st(3), { body: 'oops' })).data;
    expect((await call('DELETE', `/v1/chat/messages/${own.id}`, st(2))).status).toBe(403);
    expect((await call('DELETE', `/v1/chat/messages/${own.id}`, st(3))).status).toBe(200);
    const deleted = (await call('GET', `/v1/events/${fx.e.e2}/chat/messages`, org1())).data.find((x: { id: string }) => x.id === own.id);
    expect(deleted).toMatchObject({ status: 'deleted', body: '' });

    expect((await call('POST', `/v1/events/${fx.e.e2}/chat/mutes`, org2(), { userId: fx.u.s3, minutes: 10 })).status).toBe(404);
    expect((await call('POST', `/v1/events/${fx.e.e2}/chat/mutes`, org1(), { userId: fx.u.s3, minutes: 10 })).status).toBe(200);
    const muted = await call('POST', `/v1/events/${fx.e.e2}/chat/messages`, st(3), { body: 'still here' });
    expect(muted.status).toBe(403);
    expect(muted.error.message).toMatch(/muted/);
  });
});

describe('Q&A', () => {
  let qid: string;
  it('participants ask and upvote once; organizers answer, pin and hide; other events cannot reach it', async () => {
    const q = await call('POST', `/v1/events/${fx.e.e2}/questions`, st(1), { body: 'Is parking available?' });
    expect(q.status).toBe(201);
    qid = q.data.id;
    await call('POST', `/v1/events/${fx.e.e2}/questions`, st(2), { body: 'Will slides be shared?' });
    expect((await call('PUT', `/v1/questions/${qid}/upvote`, st(2))).data).toMatchObject({ upvotes: 1, upvotedByMe: true });
    expect((await call('PUT', `/v1/questions/${qid}/upvote`, st(2))).data.upvotes).toBe(1);
    expect((await call('PUT', `/v1/questions/${qid}/upvote`, fac())).status).toBe(403);
    expect((await call('POST', `/v1/questions/${qid}/answer`, st(2), { answer: 'Yes' })).status).toBe(403);
    expect((await call('POST', `/v1/questions/${qid}/answer`, org2(), { answer: 'Yes' })).status).toBe(404);
    const ans = await call('POST', `/v1/questions/${qid}/answer`, org1(), { answer: 'Yes, lot B.' });
    expect(ans.data).toMatchObject({ answer: 'Yes, lot B.', status: 'visible' });
    expect(ans.data.answeredAt).not.toBeNull();
    await call('PUT', `/v1/questions/${qid}/pin`, org1());
    const list = (await call('GET', `/v1/events/${fx.e.e2}/questions`, st(3))).data;
    expect(list[0]).toMatchObject({ id: qid, pinned: true });
    expect((await call('GET', `/v1/events/${fx.e.e2}/questions?answered=false`, st(3))).data.map((x: { body: string }) => x.body)).toEqual(['Will slides be shared?']);
    expect((await call('GET', `/v1/events/${fx.e.e2}/questions`, st(4))).status).toBe(404);
    expect((await call('POST', `/v1/events/${fx.e.e1}/questions`, st(1), { body: 'After the fact?' })).status).toBe(409);
  });

  it('reported and hidden questions', async () => {
    expect((await call('POST', `/v1/questions/${qid}/reports`, st(3), { reason: 'Off topic' })).status).toBe(202);
    expect((await fx.pg.query(`SELECT count(*)::int AS c FROM reports WHERE target_type = 'event_question'`)).rows[0]).toEqual({ c: 1 });
    expect((await call('POST', `/v1/questions/${qid}/hide`, org1())).status).toBe(200);
    expect((await call('GET', `/v1/events/${fx.e.e2}/questions`, st(3))).data.map((x: { id: string }) => x.id)).not.toContain(qid);
    expect((await call('GET', `/v1/events/${fx.e.e2}/questions`, org1())).data.find((x: { id: string }) => x.id === qid)).toMatchObject({ status: 'hidden', pinned: false });
    expect((await call('PUT', `/v1/questions/${qid}/upvote`, st(3))).status).toBe(404);
  });
});

describe('polls', () => {
  const create = async (body: object) => (await call('POST', `/v1/events/${fx.e.e2}/polls`, org1(), { question: 'Which track?', options: ['AI', 'Robotics'], ...body })).data;

  it('drafts are invisible to participants until opened; only registrants vote; a second vote replaces the first', async () => {
    const p = await create({});
    expect(p).toMatchObject({ status: 'draft', resultsVisible: true, totalVotes: 0 });
    expect((await call('GET', `/v1/events/${fx.e.e2}/polls`, st(1))).data.map((x: { id: string }) => x.id)).not.toContain(p.id);
    expect((await call('POST', `/v1/polls/${p.id}/votes`, st(1), { optionId: p.options[0].id })).status).toBe(404);
    expect((await call('POST', `/v1/polls/${p.id}/open`, st(1))).status).toBe(403);
    expect((await call('POST', `/v1/polls/${p.id}/open`, org2())).status).toBe(404);
    expect((await call('POST', `/v1/polls/${p.id}/open`, org1())).data.status).toBe('open');

    expect((await call('POST', `/v1/polls/${p.id}/votes`, st(1), { optionId: p.options[0].id })).data).toMatchObject({ myOptionId: p.options[0].id, totalVotes: 1 });
    const again = (await call('POST', `/v1/polls/${p.id}/votes`, st(1), { optionId: p.options[1].id })).data;
    expect(again).toMatchObject({ myOptionId: p.options[1].id, totalVotes: 1 });
    expect(again.options.map((o: { votes: number }) => o.votes)).toEqual([0, 1]);
    expect((await call('POST', `/v1/polls/${p.id}/votes`, fac(), { optionId: p.options[0].id })).status).toBe(403);
    expect((await call('POST', `/v1/polls/${p.id}/votes`, org1(), { optionId: p.options[0].id })).status).toBe(403);
    expect((await call('POST', `/v1/polls/${p.id}/votes`, st(4), { optionId: p.options[0].id })).status).toBe(404);
    const other = await create({ question: 'Lunch?', open: true });
    expect((await call('POST', `/v1/polls/${p.id}/votes`, st(2), { optionId: other.options[0].id })).status).toBe(400);

    expect((await call('POST', `/v1/polls/${p.id}/close`, org1())).data.status).toBe('closed');
    expect((await call('POST', `/v1/polls/${p.id}/votes`, st(2), { optionId: p.options[0].id })).status).toBe(409);
    expect((await call('POST', `/v1/polls/${p.id}/open`, org1())).status).toBe(409);
  });

  it('results follow the poll\'s setting: after_close and manual stay hidden from participants', async () => {
    const late = await create({ question: 'Rate the venue', resultsVisibility: 'after_close', open: true });
    const v = (await call('POST', `/v1/polls/${late.id}/votes`, st(2), { optionId: late.options[0].id })).data;
    expect(v).toMatchObject({ resultsVisible: false, totalVotes: null, myOptionId: late.options[0].id });
    expect(v.options.every((o: { votes: number | null }) => o.votes === null)).toBe(true);
    expect((await call('GET', `/v1/events/${fx.e.e2}/polls`, org1())).data.find((x: { id: string }) => x.id === late.id).totalVotes).toBe(1);
    await call('POST', `/v1/polls/${late.id}/close`, org1());
    const listed = async (id: string) => (await call('GET', `/v1/events/${fx.e.e2}/polls`, st(3))).data.find((x: { id: string }) => x.id === id);
    expect((await listed(late.id)).totalVotes).toBe(1);

    const manual = await create({ question: 'Secret ballot', resultsVisibility: 'manual', open: true });
    await call('POST', `/v1/polls/${manual.id}/votes`, st(2), { optionId: manual.options[1].id });
    await call('POST', `/v1/polls/${manual.id}/close`, org1());
    expect((await listed(manual.id)).totalVotes).toBeNull();
    await call('POST', `/v1/polls/${manual.id}/results/publish`, org1());
    expect((await listed(manual.id)).options.map((o: { votes: number }) => o.votes)).toEqual([0, 1]);
  });

  it('concurrent votes keep exact counts: one row per voter', async () => {
    const p = await create({ question: 'Concurrency?', open: true });
    const [a, b] = p.options.map((o: { id: string }) => o.id);
    await Promise.all([1, 2, 3, 1, 2, 3, 1].map((n, i) => call('POST', `/v1/polls/${p.id}/votes`, st(n), { optionId: i % 2 ? a : b })));
    const final = (await call('GET', `/v1/events/${fx.e.e2}/polls`, org1())).data.find((x: { id: string }) => x.id === p.id);
    expect(final.totalVotes).toBe(3);
    expect((await fx.pg.query('SELECT count(*)::int AS c FROM poll_votes WHERE poll_id = $1', [p.id])).rows[0]).toEqual({ c: 3 });
  });

  it('admins manage any event\'s polls', async () => {
    const p = (await call('POST', `/v1/events/${fx.e.e4}/polls`, admin(), { question: 'Admin poll?', options: ['Yes', 'No'] })).data;
    expect(p.status).toBe('draft');
    expect((await call('GET', `/v1/events/${fx.e.e4}/polls`, org1())).status).toBe(404);
  });
});
