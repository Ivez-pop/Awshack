import { describe, expect, it } from 'vitest';
import * as administration from '../../../src/modules/administration/schemas';
import { administrationModule } from '../../../src/modules/administration/routes';

describe('administration contracts', () => {
  it('rejection requires a note, approval does not', () => {
    expect(administration.DecisionBody.safeParse({ decision: 'reject' }).success).toBe(false);
    expect(administration.DecisionBody.safeParse({ decision: 'reject', note: 'Duplicate event' }).success).toBe(true);
    expect(administration.DecisionBody.safeParse({ decision: 'approve' }).success).toBe(true);
  });
  it('every /admin route is admin-only', () => {
    for (const r of administrationModule.routes.filter((x) => x.path.startsWith('/v1/admin/'))) {
      expect(r.auth, r.operationId).toEqual({ roles: ['admin'] });
    }
  });
});
