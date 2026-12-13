import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../../src/app';
import { loadConfig } from '../../../src/config';
import { AnalyticsAccess, AnalyticsService, PgAnalyticsRepository, createAnalyticsHandlers } from '../../../src/modules/analytics';
import type { AuthProvider } from '../../../src/middleware/auth';
import type { Principal, Role } from '../../../src/shared/types';
import { createFixture, NOW } from './fixture';

type Fx = Awaited<ReturnType<typeof createFixture>>;
let fx: Fx;
let app: FastifyInstance;

const headerAuth: AuthProvider = {
  authenticate: async (req) => {
    const raw = req.headers['x-test-principal'];
    return typeof raw === 'string' ? (JSON.parse(raw) as Principal) : null;
  },
};
const as = (sub: string, ...roles: Role[]) => ({ 'x-test-principal': JSON.stringify({ kind: 'user', userId: sub, roles }) });
const get = (url: string, headers?: Record<string, string>) => app.inject({ method: 'GET', url, headers });
const org1 = () => as('sub-org1', 'organizer');
const enc = encodeURIComponent;
const cursor = (parts: unknown) => Buffer.from(JSON.stringify(parts)).toString('base64url');

beforeAll(async () => {
  fx = await createFixture();
  const svc = new AnalyticsService(new AnalyticsAccess(fx.db), new PgAnalyticsRepository(fx.db, () => NOW));
  app = await buildApp({
    config: loadConfig({ COLLEGE_EMAIL_DOMAINS: 'example.edu', LOG_LEVEL: 'silent', RATE_LIMIT_MAX: '10000' }),
    auth: headerAuth, handlers: createAnalyticsHandlers(svc), validateResponses: true,
  });
}, 60_000);
afterAll(async () => { await app.close(); await fx.close(); });

const restricted = () => [
  '/v1/dashboards/organizer', '/v1/dashboards/faculty', '/v1/dashboards/admin', '/v1/analytics/scan-conflicts', '/v1/analytics/assistant',
  '/v1/analytics/assistant/unanswered', `/v1/organizers/${fx.org1}/analytics/followers`, `/v1/events/${fx.e.e1}/analytics/attendance`,
  `/v1/events/${fx.e.e1}/reports/gates`, `/v1/events/${fx.e.e1}/reports/participants`, `/v1/events/${fx.e.e1}/reports/attendance.csv`,
];

describe('volunteers', () => {
  it('cannot reach any organizer, faculty, admin or event report', async () => {
    for (const url of restricted()) expect((await get(url, as('sub-s1', 'volunteer'))).statusCode, url).toBe(403);
  });
});

describe('role claims', () => {
  it('cannot widen access with a role the database does not back: an organizer claim with no membership sees nothing', async () => {
    const fake = as('sub-s1', 'organizer'); // valid account, organizer group in the token, but no organizer_members row
    expect((await get(`/v1/events/${fx.e.e1}/reports/participants`, fake)).statusCode).toBe(404);
    expect((await get('/v1/analytics/scan-conflicts', fake)).json().data).toEqual([]);
    const dash = (await get('/v1/dashboards/organizer', fake)).json().data;
    expect(dash.widgets.find((w: { id: string }) => w.id === 'events').data.total).toBe(0);
  });

  it('does not let a faculty claim read an unassigned event or its CSV', async () => {
    const fac = as('sub-fac', 'faculty');
    expect((await get(`/v1/events/${fx.e.e4}/reports/attendance.csv`, fac)).statusCode).toBe(404);
    expect((await get(`/v1/events/${fx.e.e2}/reports/participants`, fac)).statusCode).toBe(404);
  });

  it('keeps the export behind the same checks as the report', async () => {
    expect((await get(`/v1/events/${fx.e.e1}/reports/attendance.csv`)).statusCode).toBe(401);
    expect((await get(`/v1/events/${fx.e.e1}/reports/attendance.csv`, as('sub-s1', 'student'))).statusCode).toBe(403);
    expect((await get(`/v1/events/${fx.e.e1}/reports/attendance.csv`, as('sub-org2', 'organizer'))).statusCode).toBe(404);
    const ok = await get(`/v1/events/${fx.e.e1}/reports/attendance.csv`, org1());
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
  });
});

describe('injection and tampering', () => {
  it('rejects SQL in enum, id, time zone and date parameters before it reaches the database', async () => {
    const payloads = [
      `/v1/dashboards/organizer?timezone=${enc("UTC') ; DROP TABLE users; --")}`,
      `/v1/dashboards/organizer?granularity=${enc("day'); DROP TABLE users; --")}`,
      `/v1/dashboards/organizer?from=${enc("2026-01-01' OR '1'='1")}`,
      `/v1/analytics/scan-conflicts?status=${enc("open' OR '1'='1")}`,
      `/v1/analytics/scan-conflicts?kind=${enc('wrong_gate; SELECT 1')}`,
      `/v1/analytics/scan-conflicts?eventId=${enc("x' OR '1'='1")}`,
      `/v1/analytics/assistant?eventId=${enc('00000000-0000-0000-0000-000000000000 OR 1=1')}`,
      `/v1/events/${enc("1' OR '1'='1")}/reports/gates`,
    ];
    for (const url of payloads) expect((await get(url, org1())).statusCode, url).toBe(400);
    expect((await fx.pg.query('SELECT count(*)::int AS n FROM users')).rows).toEqual([{ n: 12 }]);
  });

  it('answers a tampered or foreign cursor with 400, not a database error', async () => {
    const bad = [
      'not-base64!!', cursor(['x', 'y']), cursor(["2026-01-01'; DROP TABLE users; --", fx.r.s1.reg]), cursor([1, 2]), cursor({ a: 1 }),
      cursor(['2026-06-10 10:00:00+00', 'not-a-uuid']), 'a'.repeat(512),
    ];
    for (const c of bad) {
      for (const url of [`/v1/events/${fx.e.e1}/reports/participants?cursor=${enc(c)}`, `/v1/analytics/scan-conflicts?cursor=${enc(c)}`,
        `/v1/analytics/assistant/unanswered?cursor=${enc(c)}`]) {
        const r = await get(url, org1());
        expect(r.statusCode, `${url}`).toBe(400);
      }
      expect((await get(`/v1/dashboards/student/history?cursor=${enc(c)}`, as('sub-s1', 'student'))).statusCode).toBe(400);
    }
  });

  it('treats a cursor from another caller\'s listing as a position only: it never reveals their rows', async () => {
    const theirs = (await get(`/v1/dashboards/student/history?limit=1`, as('sub-s1', 'student'))).json().page.nextCursor as string;
    const mine = (await get(`/v1/dashboards/student/history?cursor=${enc(theirs)}`, as('sub-s2', 'student'))).json().data as { registrationId: string }[];
    expect(mine.every((r) => r.registrationId === fx.r.s2.reg)).toBe(true);
  });

  it('stores user-written text as data and returns it inertly', async () => {
    const r = await get(`/v1/events/${fx.e.e1}/reports/participants?status=no_show`, org1());
    expect(r.json().data[0].displayName).toBe('=Student Three'); // JSON keeps the raw value; only CSV neutralises it
  });
});

describe('response size and abuse limits', () => {
  it('caps page size and rejects oversized pages', async () => {
    expect((await get(`/v1/events/${fx.e.e1}/reports/participants?limit=101`, org1())).statusCode).toBe(400);
    expect((await get(`/v1/events/${fx.e.e1}/reports/participants?limit=100`, org1())).statusCode).toBe(200);
  });

  it('rate-limits expensive analytics routes per client', async () => {
    const limited = await buildApp({
      config: loadConfig({ COLLEGE_EMAIL_DOMAINS: 'example.edu', LOG_LEVEL: 'silent', RATE_LIMIT_MAX: '10000' }),
      auth: headerAuth, handlers: createAnalyticsHandlers(new AnalyticsService(new AnalyticsAccess(fx.db), new PgAnalyticsRepository(fx.db, () => NOW))),
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 32; i++) codes.push((await limited.inject({ method: 'GET', url: '/v1/dashboards/organizer', headers: org1() })).statusCode);
      expect(codes.slice(0, 30).every((c) => c === 200)).toBe(true);
      expect(codes.slice(30)).toEqual([429, 429]);
      const csv: number[] = [];
      for (let i = 0; i < 11; i++) csv.push((await limited.inject({ method: 'GET', url: `/v1/events/${fx.e.e1}/reports/attendance.csv`, headers: org1() })).statusCode);
      expect(csv.at(-1)).toBe(429);
    } finally { await limited.close(); }
  });

  it('returns consistent results under concurrent dashboard requests', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      get(i % 2 ? '/v1/dashboards/organizer' : '/v1/dashboards/admin', i % 2 ? org1() : as('sub-admin', 'admin'))));
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    const bodies = new Set(results.filter((_, i) => i % 2).map((r) => r.body));
    expect(bodies.size).toBe(1);
  });

  it('does not include fields beyond the documented contract in participant rows', async () => {
    const row = (await get(`/v1/events/${fx.e.e1}/reports/participants?limit=1`, org1())).json().data[0];
    expect(Object.keys(row).sort()).toEqual(['attendanceStatus', 'displayName', 'enrollmentNo', 'entryMethod', 'firstEntryAt', 'registrationId', 'registrationStatus', 'ticketStatus', 'ticketType']);
  });
});
