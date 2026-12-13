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
let e6: string; // published, Robotics Club; confirmed s1, s2, s3; used for chat concurrency
const apps: FastifyInstance[] = [];

const headerAuth: AuthProvider = {
  authenticate: async (req) => {
    const raw = req.headers['x-test-principal'];
    return typeof raw === 'string' ? (JSON.parse(raw) as Principal) : null;
  },
};
const as = (sub: string, ...roles: Role[]) => ({ 'x-test-principal': JSON.stringify({ kind: 'user', userId: sub, roles }) });
const org1 = () => as('sub-org1', 'organizer');
const org2 = () => as('sub-org2', 'organizer');
const st = (n: number) => as(`sub-s${n}`, 'student');

/** Each app has its own in-memory rate-limit store, so tests that exhaust a limit get their own. */
async function makeApp(rateLimitMax = '10000') {
  const app = await buildApp({
    config: loadConfig({ COLLEGE_EMAIL_DOMAINS: 'example.edu', LOG_LEVEL: 'silent', RATE_LIMIT_MAX: rateLimitMax }),
    auth: headerAuth, validateResponses: true,
    handlers: createNotificationHandlers(new InboxService(fx.db, new EventAccess(fx.db)), new RoomsService(fx.db, new CommsAccess(fx.db), new NotificationWorker(fx.db, new FakeEmail()))),
  });
  apps.push(app);
  return async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, headers?: Record<string, string>, payload?: unknown) => {
    const r = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
    const json = r.body ? r.json() : {};
    return { status: r.statusCode, data: json.data, page: json.page, error: json.error };
  };
}
let call: Awaited<ReturnType<typeof makeApp>>;

beforeAll(async () => {
  fx = await createFixture();
  await setupCommunication(fx);
  e6 = (await fx.pg.query<{ id: string }>(
    `INSERT INTO events (organizer_id, created_by, title, category, status, starts_at, ends_at) VALUES ($1, $2, 'Hack Night', 'tech', 'published', '2026-07-01T18:00Z', '2026-07-01T23:00Z') RETURNING id`,
    [fx.org1, fx.u.org1])).rows[0]!.id;
  const tt = (await fx.pg.query<{ id: string }>(`INSERT INTO ticket_types (event_id, name, capacity) VALUES ($1, 'General', 50) RETURNING id`, [e6])).rows[0]!.id;
  for (const u of [fx.u.s1, fx.u.s2, fx.u.s3]) await fx.pg.query(`INSERT INTO registrations (event_id, ticket_type_id, user_id, status) VALUES ($1, $2, $3, 'confirmed')`, [e6, tt, u]);
  call = await makeApp();
}, 60_000);
afterAll(async () => { for (const a of apps) await a.close(); await fx.close(); });

describe('broken access control and IDOR', () => {
  it('every item endpoint answers 404 for an item of an event the caller is not part of', async () => {
    // Items in E4 (Drama Club). s2 has no registration there; org1 is not a Drama Club member.
    const ann = (await call('POST', `/v1/events/${fx.e.e4}/announcements`, org2(), { title: 'Drama only', body: 'x' })).data;
    const poll = (await call('POST', `/v1/events/${fx.e.e4}/polls`, org2(), { question: 'Drama poll?', options: ['a', 'b'], open: true })).data;
    const q = (await fx.pg.query<{ id: string }>(`INSERT INTO event_questions (event_id, user_id, body) VALUES ($1, $2, 'Drama question') RETURNING id`, [fx.e.e4, fx.u.s1])).rows[0]!.id;
    const room = (await fx.pg.query<{ id: string }>(`INSERT INTO chat_rooms (event_id) VALUES ($1) RETURNING id`, [fx.e.e4])).rows[0]!.id;
    const msg = (await fx.pg.query<{ id: string }>(`INSERT INTO chat_messages (room_id, event_id, user_id, body) VALUES ($1, $2, $3, 'Drama chat') RETURNING id`, [room, fx.e.e4, fx.u.s1])).rows[0]!.id;
    const reqs: [Parameters<typeof call>[0], string, unknown?][] = [
      ['PATCH', `/v1/announcements/${ann.id}`, { title: 'x' }], ['POST', `/v1/announcements/${ann.id}/publish`], ['POST', `/v1/announcements/${ann.id}/unpublish`],
      ['DELETE', `/v1/announcements/${ann.id}`], ['PUT', `/v1/announcements/${ann.id}/pin`], ['DELETE', `/v1/announcements/${ann.id}/pin`],
      ['DELETE', `/v1/chat/messages/${msg}`], ['POST', `/v1/chat/messages/${msg}/reports`, { reason: 'nosy' }], ['POST', `/v1/chat/messages/${msg}/hide`],
      ['PUT', `/v1/questions/${q}/upvote`], ['POST', `/v1/questions/${q}/answer`, { answer: 'x' }], ['PUT', `/v1/questions/${q}/pin`],
      ['DELETE', `/v1/questions/${q}/pin`], ['POST', `/v1/questions/${q}/hide`], ['POST', `/v1/questions/${q}/reports`, { reason: 'nosy' }],
      ['POST', `/v1/polls/${poll.id}/votes`, { optionId: poll.options[0].id }], ['POST', `/v1/polls/${poll.id}/open`], ['POST', `/v1/polls/${poll.id}/close`],
      ['POST', `/v1/polls/${poll.id}/results/publish`],
      ['GET', `/v1/events/${fx.e.e4}/chat/messages`], ['GET', `/v1/events/${fx.e.e4}/questions`], ['GET', `/v1/events/${fx.e.e4}/polls`],
      ['POST', `/v1/events/${fx.e.e4}/chat/mutes`, { userId: fx.u.s1, minutes: 5 }], ['POST', `/v1/events/${fx.e.e4}/announcements`, { title: 'x', body: 'y' }],
    ];
    for (const [method, url, body] of reqs) {
      // Organizer-only routes give a student 403 at the role check, before any lookup; everything else must be 404.
      expect((await call(method, url, org1(), body)).status, `org1 ${method} ${url}`).toBe(404);
      expect([403, 404], `s2 ${method} ${url}`).toContain((await call(method, url, st(2), body)).status);
    }
    // Nothing changed.
    expect((await fx.pg.query(`SELECT title, status, pinned_at FROM event_announcements WHERE id = $1`, [ann.id])).rows[0]).toMatchObject({ title: 'Drama only', status: 'published', pinned_at: null });
    expect((await fx.pg.query(`SELECT status FROM chat_messages WHERE id = $1`, [msg])).rows[0]).toEqual({ status: 'visible' });
    expect((await fx.pg.query(`SELECT count(*)::int AS c FROM reports`)).rows[0]).toEqual({ c: 0 });
    expect((await fx.pg.query(`SELECT count(*)::int AS c FROM poll_votes WHERE poll_id = $1`, [poll.id])).rows[0]).toEqual({ c: 0 });
  });

  it('a user cannot read or change another user\'s notifications or preferences', async () => {
    await fx.pg.query(`INSERT INTO notifications (user_id, category, title, body) VALUES ($1, 'announcement', 'For s1 only', 'private')`, [fx.u.s1]);
    const id = (await fx.pg.query<{ id: string }>(`SELECT id FROM notifications WHERE title = 'For s1 only'`)).rows[0]!.id;
    await fx.pg.query(`INSERT INTO notification_deliveries (notification_id, channel, status) VALUES ($1, 'in_app', 'sent')`, [id]);
    expect((await call('GET', '/v1/notifications', st(2))).data.map((n: { id: string }) => n.id)).not.toContain(id);
    expect((await call('POST', `/v1/notifications/${id}/read`, st(2))).status).toBe(404);
    await call('POST', '/v1/notifications/read-all', st(2));
    expect((await fx.pg.query(`SELECT read_at FROM notifications WHERE id = $1`, [id])).rows[0]).toEqual({ read_at: null });
    // The preference API has no user parameter: a body naming another user is ignored by validation, the caller's own row changes.
    await call('PUT', '/v1/users/me/notification-preferences', st(2), { userId: fx.u.s1, preferences: [{ category: 'announcement', channel: 'email', enabled: false }] });
    expect((await fx.pg.query(`SELECT user_id FROM notification_preferences`)).rows).toEqual([{ user_id: fx.u.s2 }]);
    expect((await call('PATCH', `/v1/organizers/${fx.org2}/follow`, st(1), { notifyEmail: false })).status).toBe(404); // s1 does not follow Drama Club
  });

  it('the author is the caller, never a value from the request (no impersonation)', async () => {
    const a = (await call('POST', `/v1/events/${fx.e.e2}/announcements`, org1(), { title: 'Signed', body: 'x', authorId: fx.u.admin, eventId: fx.e.e4, notifyRegistrants: false })).data;
    expect(a.eventId).toBe(fx.e.e2);
    expect((await fx.pg.query(`SELECT author_id FROM event_announcements WHERE id = $1`, [a.id])).rows[0]).toEqual({ author_id: fx.u.org1 });
    const m = (await call('POST', `/v1/events/${e6}/chat/messages`, st(1), { body: 'me', userId: fx.u.s2 })).data;
    expect(m.userId).toBe(fx.u.s1);
  });

  it('moderation needs the organizer role and membership; faculty and students cannot moderate', async () => {
    const m = (await call('POST', `/v1/events/${fx.e.e2}/chat/messages`, st(2), { body: 'moderate me?' })).data;
    expect((await call('POST', `/v1/chat/messages/${m.id}/hide`, st(1))).status).toBe(403);
    expect((await call('POST', `/v1/chat/messages/${m.id}/hide`, as('sub-fac', 'faculty'))).status).toBe(403);
    expect((await call('POST', `/v1/chat/messages/${m.id}/hide`, org2())).status).toBe(404);
    // An organizer *member* without the organizer role in their token is not a moderator.
    expect((await call('POST', `/v1/chat/messages/${m.id}/hide`, as('sub-org1', 'student'))).status).toBe(403);
    expect((await call('POST', `/v1/events/${fx.e.e2}/chat/mutes`, st(1), { userId: fx.u.s2, minutes: 5 })).status).toBe(403);
  });

  it('hidden questions cannot be reported (or confirmed to exist) by participants', async () => {
    const q = (await call('POST', `/v1/events/${fx.e.e2}/questions`, st(1), { body: 'Hidden soon?' })).data;
    await call('POST', `/v1/questions/${q.id}/hide`, org1());
    expect((await call('POST', `/v1/questions/${q.id}/reports`, st(2), { reason: 'still here' })).status).toBe(404);
    expect((await call('POST', `/v1/questions/${q.id}/reports`, org1(), { reason: 'audit' })).status).toBe(202);
  });

  it('a token without an active profile reads public announcements like an anonymous caller', async () => {
    expect((await call('GET', `/v1/events/${fx.e.e2}/announcements`, as('sub-nobody', 'student'))).status).toBe(200);
    expect((await call('GET', `/v1/events/${fx.e.e2}/announcements`, as('sub-susp', 'student'))).status).toBe(200);
    expect((await call('GET', `/v1/events/${fx.e.e2}/chat/messages`, as('sub-susp', 'student'))).status).toBe(403);
  });
});

describe('WebSocket endpoint', () => {
  it('rejects unauthenticated upgrades and reports itself unimplemented to signed-in users', async () => {
    expect((await call('GET', `/v1/events/${fx.e.e2}/chat/ws`)).status).toBe(401);
    expect((await call('GET', `/v1/events/${fx.e.e2}/chat/ws`, st(1))).status).toBe(501);
  });
});

describe('injection and input validation', () => {
  it('treats SQL and markup in text as data', async () => {
    const before = (await fx.pg.query(`SELECT count(*)::int AS c FROM users`)).rows[0];
    const evil = `'); DROP TABLE users; -- <script>alert(1)</script>`;
    const m = (await call('POST', `/v1/events/${e6}/chat/messages`, st(2), { body: evil })).data;
    expect(m.body).toBe(evil);
    const q = (await call('POST', `/v1/events/${e6}/questions`, st(2), { body: evil })).data;
    expect(q.body).toBe(evil);
    expect((await fx.pg.query(`SELECT count(*)::int AS c FROM users`)).rows[0]).toEqual(before);
  });

  it('rejects malformed ids, filters, cursors and oversized or invalid bodies with 400', async () => {
    const bad: [Parameters<typeof call>[0], string, unknown?][] = [
      ['GET', `/v1/events/not-a-uuid/chat/messages`],
      ['GET', `/v1/events/${fx.e.e2}/announcements?status=draft'%20OR%20'1'='1`],
      ['GET', `/v1/events/${fx.e.e2}/questions?answered=maybe`],
      ['GET', `/v1/events/${fx.e.e2}/chat/messages?cursor=${Buffer.from(JSON.stringify(["2026-01-01' OR 1=1 --", 'x'])).toString('base64url')}`],
      ['GET', `/v1/events/${fx.e.e2}/chat/messages?limit=101`],
      ['GET', `/v1/events/${fx.e.e2}/chat/messages?after=yesterday`],
      ['POST', `/v1/events/${e6}/chat/messages`, { body: 'x'.repeat(1001) }],
      ['POST', `/v1/events/${e6}/questions`, { body: 'hi' }],
      ['POST', `/v1/events/${fx.e.e2}/polls`, { question: 'Too many?', options: Array.from({ length: 11 }, (_, i) => `o${i}`) }],
      ['POST', `/v1/events/${fx.e.e2}/polls`, { question: 'Same?', options: ['Yes', 'yes'] }],
      ['POST', `/v1/events/${fx.e.e2}/polls`, { question: 'Vis?', options: ['a', 'b'], resultsVisibility: 'never' }],
      ['POST', `/v1/events/${fx.e.e2}/chat/mutes`, { userId: fx.u.s1, minutes: 0 }],
      ['POST', `/v1/events/${fx.e.e2}/announcements`, { title: '', body: 'x' }],
      ['POST', `/v1/notifications/not-a-uuid/read`],
    ];
    for (const [method, url, body] of bad) {
      const h = method === 'POST' && (url.includes('polls') || url.includes('mutes') || url.includes('announcements')) ? org1() : st(2);
      expect((await call(method, url, h, body)).status, `${method} ${url}`).toBe(400);
    }
  });
});

describe('abuse limits', () => {
  it('per-user flood control: an 11th chat message within 30 s and a 6th question within 10 minutes answer 429', async () => {
    const own = await makeApp();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await own('POST', `/v1/events/${e6}/chat/messages`, st(3), { body: `msg ${i}` })).status);
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true);
    expect(codes[10]).toBe(429);
    const q: number[] = [];
    for (let i = 0; i < 6; i++) q.push((await own('POST', `/v1/events/${e6}/questions`, st(3), { body: `Question number ${i}` })).status);
    expect(q).toEqual([201, 201, 201, 201, 201, 429]);
    // Organizers are exempt from flood control (per-IP route limits still apply).
    for (let i = 0; i < 11; i++) expect((await own('POST', `/v1/events/${e6}/chat/messages`, org1(), { body: `org ${i}` })).status).toBe(201);
  });

  it('per-IP route limits: the 31st message and the 11th report in a minute answer 429', async () => {
    const own = await makeApp();
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await own('POST', `/v1/events/${e6}/chat/messages`, org1(), { body: `ip ${i}` })).status;
    expect(last).toBe(429);
    const target = (await call('GET', `/v1/events/${e6}/chat/messages`, st(1))).data[0].id;
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await own('POST', `/v1/chat/messages/${target}/reports`, st(1), { reason: 'spam spam' })).status);
    expect(codes[10]).toBe(429);
  });
});

describe('concurrency', () => {
  it('concurrent messages from several users are all stored once, in one room, in a stable order that pages without gaps', async () => {
    await fx.pg.query('DELETE FROM chat_messages WHERE event_id = $1', [e6]);
    await fx.pg.query('DELETE FROM chat_rooms WHERE event_id = $1', [e6]);
    const own = await makeApp();
    const posts = [1, 2, 3].flatMap((n) => Array.from({ length: 5 }, (_, i) => own('POST', `/v1/events/${e6}/chat/messages`, as(`sub-s${n}`, 'student'), { body: `s${n}-${i}` })));
    const results = await Promise.all([...posts, ...Array.from({ length: 5 }, (_, i) => own('POST', `/v1/events/${e6}/chat/messages`, org1(), { body: `o-${i}` }))]);
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect((await fx.pg.query('SELECT count(*)::int AS c FROM chat_rooms WHERE event_id = $1', [e6])).rows[0]).toEqual({ c: 1 });
    const seen: { id: string; createdAt: string }[] = [];
    let cursor: string | null = null;
    do {
      const p = await own('GET', `/v1/events/${e6}/chat/messages?limit=7${cursor ? `&cursor=${cursor}` : ''}`, st(1));
      seen.push(...p.data);
      cursor = p.page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(20);
    expect(new Set(seen.map((m) => m.id)).size).toBe(20);
    for (let i = 1; i < seen.length; i++) expect(seen[i - 1]!.createdAt >= seen[i]!.createdAt).toBe(true);
  });

  it('a burst of votes by the same users keeps one vote each and exact totals', async () => {
    const p = (await call('POST', `/v1/events/${e6}/polls`, org1(), { question: 'Burst?', options: ['a', 'b', 'c'], open: true })).data;
    const own = await makeApp();
    const votes = Array.from({ length: 24 }, (_, i) => own('POST', `/v1/polls/${p.id}/votes`, st((i % 3) + 1), { optionId: p.options[i % 3].id }));
    expect((await Promise.all(votes)).every((r) => r.status === 200)).toBe(true);
    const final = (await call('GET', `/v1/events/${e6}/polls`, org1())).data.find((x: { id: string }) => x.id === p.id);
    expect(final.totalVotes).toBe(3);
    expect(final.options.map((o: { votes: number }) => o.votes)).toEqual([1, 1, 1]);
  });
});

describe('announcement unpublishing', () => {
  it('returns to draft (hidden again) and republishing does not notify the same people twice', async () => {
    const a = (await call('POST', `/v1/events/${e6}/announcements`, org1(), { title: 'Venue map', body: 'See attached.' })).data;
    const count = async () => (await fx.pg.query(`SELECT count(*)::int AS c FROM notifications WHERE dedupe_key = $1`, [`announcement.published:${a.id}`])).rows[0];
    expect(await count()).toEqual({ c: 3 });
    expect((await call('POST', `/v1/announcements/${a.id}/unpublish`, st(1))).status).toBe(403);
    const d = (await call('POST', `/v1/announcements/${a.id}/unpublish`, org1())).data;
    expect(d).toMatchObject({ status: 'draft', publishedAt: null });
    expect((await call('GET', `/v1/events/${e6}/announcements`, st(1))).data.map((x: { id: string }) => x.id)).not.toContain(a.id);
    await call('POST', `/v1/announcements/${a.id}/publish`, org1());
    expect(await count()).toEqual({ c: 3 });
  });
});
