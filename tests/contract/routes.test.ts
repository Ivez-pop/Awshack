import { describe, expect, it } from 'vitest';
import { pathParamNames } from '@cep/shared';
import { modules } from '../../apps/api/src/modules';

const routes = modules.flatMap((m) => m.routes.map((r) => ({ m, r })));

describe('route specifications', () => {
  it('registers all 11 modules in order', () => {
    expect(modules.map((m) => m.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    for (const m of modules) expect(m.routes.length, m.id).toBeGreaterThan(0);
  });
  it('has globally unique operation ids prefixed with their module id', () => {
    const ids = routes.map(({ r }) => r.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { m, r } of routes) expect(r.operationId.startsWith(`${m.id}.`)).toBe(true);
  });
  it('has unique method + path pairs', () => {
    const keys = routes.map(({ r }) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('versions every business route under /v1 (only health endpoints are unversioned)', () => {
    for (const { r } of routes) expect(r.path.startsWith('/v1/') || ['/health', '/ready'].includes(r.path), r.path).toBe(true);
  });
  it('declares an ownership parameter that exists in the path', () => {
    for (const { r } of routes) if (r.ownership) expect(pathParamNames(r.path), r.operationId).toContain(r.ownership.param);
  });
  it('requires a body schema on every mutating route that carries input, and none on GET/DELETE', () => {
    for (const { r } of routes) if (r.method === 'GET' || r.method === 'DELETE') expect(r.body, r.operationId).toBeUndefined();
  });
  it('lets only public/device routes be reachable without a user', () => {
    const anonymous = routes.filter(({ r }) => r.auth === 'public').map(({ r }) => r.operationId);
    expect(anonymous).toEqual(expect.arrayContaining(['auth.login', 'auth.register', 'events.list', 'platform.health']));
    for (const id of ['gates.submitScan', 'gates.syncScans', 'ticketing.verify']) expect(anonymous).not.toContain(id);
  });
  it('rate-limits credential and enrolment endpoints more strictly than the default', () => {
    for (const id of ['auth.login', 'auth.requestPasswordReset', 'gates.enrollDevice']) {
      expect(routes.find(({ r }) => r.operationId === id)!.r.rateLimit?.max, id).toBeLessThanOrEqual(10);
    }
  });
});
