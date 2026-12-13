import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../../src/config';
import type { Principal, Role } from '../../src/shared/types';
import { buildApp } from '../../src/app';
import type { AuthProvider, OwnershipResolver } from '../../src/middleware/auth';

const config = loadConfig({ COLLEGE_EMAIL_DOMAINS: 'example.edu', LOG_LEVEL: 'silent', RATE_LIMIT_MAX: '1000' });
const EVENT_ID = '3f1c2b4e-7f0a-4a52-9d57-6a0a9f1e2c11';

/** Test-only provider: the principal travels in a header. Production never trusts such a header. */
const headerAuth: AuthProvider = {
  authenticate: async (req) => {
    const raw = req.headers['x-test-principal'];
    return typeof raw === 'string' ? (JSON.parse(raw) as Principal) : null;
  },
};
const as = (p: Principal) => ({ 'x-test-principal': JSON.stringify(p) });
const user = (...roles: Role[]) =>
  as({ kind: 'user', userId: '00000000-0000-4000-8000-000000000001', roles });

describe('API pipeline', () => {
  let app: FastifyInstance;
  let allowManage = false;
  const ownership: OwnershipResolver = { canManage: async () => allowManage };

  beforeAll(async () => {
    app = await buildApp({
      config, auth: headerAuth, ownership,
      handlers: {
        'events.get': async ({ params }) => ({ id: params.eventId }),
        'events.cancel': async () => { throw new Error('db password=hunter2 exploded'); },
      },
    });
  });
  afterAll(() => app.close());

  it('serves health and readiness without credentials', async () => {
    const h = await app.inject('/health');
    expect(h.statusCode).toBe(200);
    expect(h.json().data.status).toBe('ok');
    expect((await app.inject('/ready')).json().data.status).toBe('ok');
  });
  it('reports degraded readiness when a dependency check fails', async () => {
    const a = await buildApp({ config, readiness: [{ name: 'database', run: async () => { throw new Error('down'); } }] });
    const r = (await a.inject('/ready')).json();
    expect(r.data).toEqual({ status: 'degraded', checks: [{ name: 'database', ok: false, detail: 'check failed' }] });
    await a.close();
  });
  it('answers 401 for protected routes without credentials', async () => {
    const r = await app.inject({ method: 'GET', url: '/v1/users/me' });
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe('UNAUTHENTICATED');
  });
  it('answers 403 when the role does not match', async () => {
    const r = await app.inject({ method: 'POST', url: '/v1/events', headers: user('student'), payload: { title: 'Hack Night', category: 'tech' } });
    expect(r.statusCode).toBe(403);
  });
  it('rejects a device credential on a user route and a user on a device route', async () => {
    const device = as({ kind: 'device', deviceId: 'd', eventId: EVENT_ID, gateId: 'g' });
    expect((await app.inject({ method: 'GET', url: '/v1/users/me', headers: device })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/v1/scans', headers: user('volunteer'), payload: {} })).statusCode).toBe(403);
  });
  it('validates bodies before reaching the handler (400 with field details)', async () => {
    const r = await app.inject({ method: 'POST', url: '/v1/events', headers: user('organizer'), payload: { title: 'x' } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.details.map((d: { path: string }) => d.path)).toEqual(expect.arrayContaining(['title', 'category']));
  });
  it('validates path parameters', async () => {
    expect((await app.inject('/v1/events/not-a-uuid')).statusCode).toBe(400);
  });
  it('answers 501 for specified-but-unimplemented endpoints, after auth and validation', async () => {
    const r = await app.inject({ method: 'POST', url: '/v1/events', headers: user('organizer'), payload: { title: 'Hack Night', category: 'tech' } });
    expect(r.statusCode).toBe(501);
    expect(r.json().error.code).toBe('NOT_IMPLEMENTED');
  });
  it('runs a registered handler and wraps its result in the data envelope', async () => {
    const r = await app.inject(`/v1/events/${EVENT_ID}`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ data: { id: EVENT_ID } });
  });
  it('enforces event ownership for non-admins and lets admins through', async () => {
    const url = `/v1/events/${EVENT_ID}/cancel`;
    const payload = { reason: 'Venue unavailable' };
    allowManage = false;
    expect((await app.inject({ method: 'POST', url, headers: user('organizer'), payload })).statusCode).toBe(403);
    allowManage = true;
    expect((await app.inject({ method: 'POST', url, headers: user('organizer'), payload })).statusCode).toBe(500); // handler ran (it throws)
    allowManage = false;
    expect((await app.inject({ method: 'POST', url, headers: user('admin'), payload })).statusCode).toBe(500); // admin bypass
  });
  it('returns 501 for ownership-protected routes when no resolver is configured', async () => {
    const a = await buildApp({ config, auth: headerAuth });
    const r = await a.inject({ method: 'POST', url: `/v1/events/${EVENT_ID}/cancel`, headers: user('organizer'), payload: { reason: 'Venue unavailable' } });
    expect(r.statusCode).toBe(501);
    await a.close();
  });
  it('hides internal error details and includes a request id', async () => {
    const r = await app.inject({ method: 'POST', url: `/v1/events/${EVENT_ID}/cancel`, headers: user('admin'), payload: { reason: 'Venue unavailable' } });
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain('hunter2');
    expect(r.json().error.requestId).toBe(r.headers['x-request-id']);
  });
  it('does not trust a client-supplied request id', async () => {
    const r = await app.inject({ url: '/health', headers: { 'x-request-id': 'attacker-chosen' } });
    expect(r.headers['x-request-id']).not.toBe('attacker-chosen');
  });
  it('uses the standard error body for unknown routes and malformed JSON', async () => {
    expect((await app.inject('/nope')).json().error.code).toBe('NOT_FOUND');
    const bad = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: { 'content-type': 'application/json' }, payload: '{oops' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION_FAILED');
  });
  it('sets security headers', async () => {
    const r = await app.inject('/health');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['strict-transport-security']).toBeDefined();
  });
});

describe('rate limiting', () => {
  it('applies the stricter per-route limit to credential endpoints', async () => {
    const a = await buildApp({ config });
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      codes.push((await a.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'a@example.edu', password: 'x' } })).statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 501)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
    await a.close();
  });
  it('applies the global limit', async () => {
    const a = await buildApp({ config: { ...config, RATE_LIMIT_MAX: 3 } });
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await a.inject('/health')).statusCode);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    await a.close();
  });
});
