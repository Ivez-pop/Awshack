import { describe, expect, it } from 'vitest';
import { createAuthHandlers } from '../../../src/modules/auth/auth-flow';
import type { ProfileStore } from '../../../src/shared/aws/profiles';

const ADMIN = { kind: 'user' as const, userId: 'admin-sub', roles: ['admin'] as const };
const STUDENT = { kind: 'user' as const, userId: 'stu-sub', roles: ['student'] as const };

function setup() {
  const groups: Record<string, string[]> = { 'stu-sub': ['student'], 'admin-sub': ['admin'] };
  const audit: { action: string; targetId: string | null }[] = [];
  const profiles = new Map<string, Record<string, unknown>>();
  const h = createAuthHandlers({
    users: {
      lookup: async (sub) => ({ email: `${sub}@example.edu`, name: sub }),
      roles: async (sub) => groups[sub] ?? null,
      grant: async (sub, r) => { groups[sub] = [...groups[sub]!, r]; },
      revoke: async (sub, r) => { groups[sub] = groups[sub]!.filter((x) => x !== r); },
    },
    profiles: {
      get: async (u: string) => ({ department: null, yearOfStudy: null, enrollmentNo: null, ...profiles.get(u) }),
      update: async (u: string, p: Record<string, unknown>) => { profiles.set(u, { ...profiles.get(u), ...p }); return { department: null, yearOfStudy: null, enrollmentNo: null, ...profiles.get(u) }; },
    } as unknown as ProfileStore,
    admin: { recordAudit: async (a) => { audit.push(a); }, isSuspended: async () => false },
  });
  const call = (op: string, principal: unknown, params: Record<string, string> = {}, body: unknown = {}) => h[op]!({ principal, params, body, query: {} } as never);
  return { call, groups, audit };
}

describe('auth flow', () => {
  it('lets a user read and update their own campus details', async () => {
    const { call } = setup();
    expect(await call('auth.updateMe', STUDENT, {}, { department: 'CSE', yearOfStudy: 3 })).toMatchObject({ id: 'stu-sub', roles: ['student'], department: 'CSE', yearOfStudy: 3, status: 'active' });
    expect(await call('auth.getMe', STUDENT)).toMatchObject({ department: 'CSE', yearOfStudy: 3, enrollmentNo: null });
  });

  it('grants and revokes roles for admins only, audited, idempotent', async () => {
    const { call, groups, audit } = setup();
    await expect(call('auth.grantRole', STUDENT, { userId: 'stu-sub', role: 'organizer' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await call('auth.grantRole', ADMIN, { userId: 'stu-sub', role: 'organizer' })).toMatchObject({ roles: ['student', 'organizer'] });
    await call('auth.grantRole', ADMIN, { userId: 'stu-sub', role: 'organizer' });
    expect(groups['stu-sub']).toEqual(['student', 'organizer']);
    expect(await call('auth.listUserRoles', ADMIN, { userId: 'stu-sub' })).toEqual(['student', 'organizer']);
    await call('auth.revokeRole', ADMIN, { userId: 'stu-sub', role: 'student' });
    expect(groups['stu-sub']).toEqual(['organizer']);
    expect(audit.map((a) => a.action)).toEqual(['role.grant', 'role.revoke']);
    await expect(call('auth.revokeRole', ADMIN, { userId: 'admin-sub', role: 'admin' })).rejects.toMatchObject({ code: 'UNPROCESSABLE' });
    await expect(call('auth.grantRole', ADMIN, { userId: 'ghost', role: 'faculty' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
