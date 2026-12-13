import { describe, expect, it } from 'vitest';
import { modules } from '../../src/modules';
import { ROLES } from '../../src/shared/types';

const routes = modules.flatMap((m) => m.routes);
const resourceParams = ['eventId', 'gateId', 'conflictId', 'deviceId'];

describe('every route is authorised', () => {
  it('uses only known roles', () => {
    for (const r of routes) if (typeof r.auth === 'object') for (const role of r.auth.roles) expect(ROLES, r.operationId).toContain(role);
  });
  it('keeps role-restricted routes on a resource behind an ownership check', () => {
    const gaps = routes
      .filter((r) => typeof r.auth === 'object' && resourceParams.some((p) => r.path.includes(`{${p}}`)) && !r.ownership)
      .filter((r) => !(r.auth as { roles: string[] }).roles.every((x) => x === 'admin')) // admin-only routes need no owner
      .map((r) => r.operationId);
    expect(gaps).toEqual([
      'ticketing.register', // student self-service on a public event: not an owner action
      // analytics checks organizer membership or faculty assignment in AnalyticsAccess (tests/modules/analytics/analytics.security.test.ts)
      'analytics.eventMetric', 'analytics.gateReport', 'analytics.participantReport', 'analytics.attendanceCsv',
    ]);
  });
});
