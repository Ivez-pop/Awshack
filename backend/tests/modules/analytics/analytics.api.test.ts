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

/** Test-only provider: the principal travels in a header. Production verifies Cognito tokens instead. */
const headerAuth: AuthProvider = {
  authenticate: async (req) => {
    const raw = req.headers['x-test-principal'];
    return typeof raw === 'string' ? (JSON.parse(raw) as Principal) : null;
  },
};
const as = (sub: string, ...roles: Role[]) => ({ 'x-test-principal': JSON.stringify({ kind: 'user', userId: sub, roles }) });
const get = (url: string, headers?: Record<string, string>) => app.inject({ method: 'GET', url, headers });

beforeAll(async () => {
  fx = await createFixture();
  const svc = new AnalyticsService(new AnalyticsAccess(fx.db), new PgAnalyticsRepository(fx.db, () => NOW));
  app = await buildApp({
    config: loadConfig({ COLLEGE_EMAIL_DOMAINS: 'example.edu', LOG_LEVEL: 'silent', RATE_LIMIT_MAX: '10000' }),
    auth: headerAuth, handlers: createAnalyticsHandlers(svc), validateResponses: true,
  });
}, 60_000);
afterAll(async () => { await app.close(); await fx.close(); });

const org1 = () => as('sub-org1', 'organizer');
const org2 = () => as('sub-org2', 'organizer');
const fac = () => as('sub-fac', 'faculty');
const admin = () => as('sub-admin', 'admin');
const student = (n = 1) => as(`sub-s${n}`, 'student');

describe('authentication and roles', () => {
  it('rejects anonymous callers on every analytics endpoint', async () => {
    for (const url of ['/v1/dashboards/student', '/v1/dashboards/organizer', '/v1/dashboards/faculty', '/v1/dashboards/admin', '/v1/analytics/scan-conflicts',
      '/v1/analytics/assistant', `/v1/events/${fx.e.e1}/reports/gates`, `/v1/events/${fx.e.e1}/analytics/attendance`]) {
      expect((await get(url)).statusCode, url).toBe(401);
    }
  });

  it('rejects a role that the route does not list', async () => {
    expect((await get('/v1/dashboards/organizer', student())).statusCode).toBe(403);
    expect((await get('/v1/dashboards/admin', org1())).statusCode).toBe(403);
    expect((await get('/v1/dashboards/student', org1())).statusCode).toBe(403);
    expect((await get('/v1/analytics/scan-conflicts', fac())).statusCode).toBe(403);
    expect((await get('/v1/analytics/assistant', fac())).statusCode).toBe(403);
    expect((await get('/v1/analytics/assistant/unanswered', student())).statusCode).toBe(403);
  });

  it('rejects a token for an account that has no platform profile, or is suspended', async () => {
    expect((await get('/v1/dashboards/student', as('sub-nobody', 'student'))).statusCode).toBe(403);
    expect((await get('/v1/dashboards/student', as('sub-susp', 'student'))).statusCode).toBe(403);
  });

  it('does not let a scanner device read analytics', async () => {
    const dev = { 'x-test-principal': JSON.stringify({ kind: 'device', deviceId: fx.d.d1, eventId: fx.e.e1, gateId: fx.g.g1 }) };
    expect((await get('/v1/dashboards/organizer', dev)).statusCode).toBe(403);
  });

  it('keeps the unimplemented parts explicit', async () => {
    expect((await get('/v1/dashboards/volunteer', as('sub-s1', 'volunteer'))).statusCode).toBe(501);
  });
});

describe('resource-level authorization', () => {
  const eventUrls = (id: string) => [
    `/v1/events/${id}/analytics/registrations`, `/v1/events/${id}/reports/gates`, `/v1/events/${id}/reports/participants`, `/v1/events/${id}/reports/attendance.csv`,
  ];

  it('lets an organizer read their own event and hides another organizer\'s event as not found', async () => {
    for (const url of eventUrls(fx.e.e1)) expect((await get(url, org1())).statusCode, url).toBe(200);
    for (const url of eventUrls(fx.e.e1)) expect((await get(url, org2())).statusCode, url).toBe(404);
    expect((await get(`/v1/events/${fx.e.e4}/reports/gates`, org1())).statusCode).toBe(404);
  });

  it('answers a non-existent event the same way as a forbidden one', async () => {
    const missing = '11111111-1111-4111-8111-111111111111';
    const a = await get(`/v1/events/${missing}/reports/gates`, org1());
    const b = await get(`/v1/events/${fx.e.e4}/reports/gates`, org1());
    expect(a.statusCode).toBe(404);
    expect(a.json()).toMatchObject({ error: { code: 'NOT_FOUND', message: b.json().error.message } });
  });

  it('limits faculty to assigned events and to attendance outcomes', async () => {
    for (const url of eventUrls(fx.e.e1)) expect((await get(url, fac())).statusCode, url).toBe(200);
    for (const url of eventUrls(fx.e.e2)) expect((await get(url, fac())).statusCode, url).toBe(404); // not assigned
    for (const m of ['tickets', 'scan-conflicts', 'engagement', 'assistant']) {
      expect((await get(`/v1/events/${fx.e.e1}/analytics/${m}`, fac())).statusCode, m).toBe(404);
    }
    expect((await get(`/v1/events/${fx.e.e1}/analytics/no-shows`, fac())).statusCode).toBe(200);
  });

  it('does not let a student read event reports even for an event they attended', async () => {
    for (const url of eventUrls(fx.e.e1)) expect((await get(url, student())).statusCode, url).toBe(403);
  });

  it('lets administrators read any event', async () => {
    for (const id of [fx.e.e1, fx.e.e4]) for (const url of eventUrls(id)) expect((await get(url, admin())).statusCode, url).toBe(200);
  });

  it('scopes conflicts and assistant reports to the caller\'s events', async () => {
    const mine = (await get('/v1/analytics/scan-conflicts', org1())).json().data as { eventId: string }[];
    expect(mine.length).toBe(2);
    expect(mine.every((c) => c.eventId === fx.e.e1)).toBe(true);
    expect((await get(`/v1/analytics/scan-conflicts?eventId=${fx.e.e4}`, org1())).statusCode).toBe(404);
    expect((await get('/v1/analytics/scan-conflicts', org2())).json().data).toHaveLength(1);
    expect((await get(`/v1/analytics/assistant?eventId=${fx.e.e1}`, org2())).statusCode).toBe(404);
    const q = (await get('/v1/analytics/assistant/unanswered', org2())).json().data as unknown[];
    expect(q).toEqual([]); // org2's event has no unanswered questions; org1's are not visible
  });

  it('lets only members read an organizer\'s follower statistics', async () => {
    expect((await get(`/v1/organizers/${fx.org1}/analytics/followers`, org1())).statusCode).toBe(200);
    expect((await get(`/v1/organizers/${fx.org1}/analytics/followers`, org2())).statusCode).toBe(404);
    expect((await get(`/v1/organizers/${fx.org1}/analytics/followers`, admin())).statusCode).toBe(200);
    expect((await get(`/v1/organizers/${fx.org1}/analytics/followers`, student())).statusCode).toBe(403);
  });

  it('shows a student only their own history', async () => {
    const s2 = (await get('/v1/dashboards/student/history', student(2))).json().data as { registrationId: string }[];
    expect(s2.map((r) => r.registrationId)).toEqual([fx.r.s2.reg]);
    const s1 = (await get('/v1/dashboards/student/history', student(1))).json().data as { registrationId: string }[];
    expect(s1.map((r) => r.registrationId)).not.toContain(fx.r.s2.reg);
  });
});

describe('privacy of responses', () => {
  it('never returns email addresses, tokens or hashes', async () => {
    const bodies = await Promise.all([
      get(`/v1/events/${fx.e.e1}/reports/participants`, org1()), get('/v1/analytics/scan-conflicts', org1()), get('/v1/dashboards/organizer', org1()),
      get('/v1/dashboards/faculty', fac()), get('/v1/dashboards/admin', admin()), get('/v1/analytics/assistant', org1()), get('/v1/analytics/assistant/unanswered', org1()),
      get(`/v1/organizers/${fx.org1}/analytics/followers`, org1()),
    ]);
    for (const b of bodies) {
      expect(b.statusCode).toBe(200);
      expect(b.body).not.toMatch(/@example\.edu|token_hash|public_key|sub-s\d/);
    }
  });

  it('returns CSV with formula neutralisation and no emails', async () => {
    const r = await get(`/v1/events/${fx.e.e1}/reports/attendance.csv`, fac());
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.body).toContain("'=Student Three");
    expect(r.body).not.toContain('@');
  });
});

describe('response contracts and validation', () => {
  it('returns schema-valid dashboards for every role', async () => {
    for (const [url, who] of [['/v1/dashboards/student', student()], ['/v1/dashboards/organizer', org1()], ['/v1/dashboards/faculty', fac()], ['/v1/dashboards/admin', admin()]] as const) {
      const r = await get(url, who);
      expect(r.statusCode, url).toBe(200);
      expect(r.json().data.widgets.length).toBeGreaterThan(0);
    }
  });

  it('pages detailed reports with the standard envelope', async () => {
    const first = await get(`/v1/events/${fx.e.e1}/reports/participants?limit=2`, org1());
    expect(first.json().data).toHaveLength(2);
    const cursor = first.json().page.nextCursor as string;
    const second = await get(`/v1/events/${fx.e.e1}/reports/participants?limit=2&cursor=${cursor}`, org1());
    expect(second.json().data.length).toBeGreaterThan(0);
    const ids = [...first.json().data, ...second.json().data].map((x: { registrationId: string }) => x.registrationId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('validates query parameters', async () => {
    const bad = [
      '/v1/dashboards/organizer?timezone=Mars/Base', '/v1/dashboards/organizer?granularity=hour', '/v1/dashboards/organizer?from=yesterday',
      '/v1/dashboards/organizer?from=2026-06-02T00:00:00Z&to=2026-06-01T00:00:00Z', '/v1/dashboards/admin?activeWindowDays=0',
      '/v1/analytics/scan-conflicts?status=maybe', '/v1/analytics/scan-conflicts?eventId=not-a-uuid', '/v1/analytics/scan-conflicts?limit=1000',
      `/v1/events/${fx.e.e1}/reports/participants?status=lost`,
    ];
    for (const url of bad) expect((await get(url, url.includes('admin') ? admin() : org1())).statusCode, url).toBe(400);
    expect((await get('/v1/events/not-a-uuid/reports/gates', org1())).statusCode).toBe(400);
  });

  it('accepts hourly granularity only for a short explicit window', async () => {
    const ok = await get('/v1/dashboards/organizer?granularity=hour&from=2026-06-10T00:00:00Z&to=2026-06-11T00:00:00Z', org1());
    expect(ok.statusCode).toBe(200);
    const tooLong = await get('/v1/dashboards/organizer?granularity=hour&from=2026-01-01T00:00:00Z&to=2026-06-11T00:00:00Z', org1());
    expect(tooLong.statusCode).toBe(400);
  });
});
