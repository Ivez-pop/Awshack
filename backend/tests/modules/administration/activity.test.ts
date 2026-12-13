import { describe, expect, it } from 'vitest';
import { createAdminHandlers } from '../../../src/modules/administration/admin-flow';

describe('platform activity', () => {
  const base = { store: {} as never, users: { lookup: async () => ({ email: '', name: '' }) }, now: () => new Date('2026-03-14T10:00:00Z') };
  const admin = { listReports: async () => ({ items: [{}, {}], nextCursor: null }) } as never;
  const call = (h: ReturnType<typeof createAdminHandlers>, roles: string[]) => h['administration.activity']!({ principal: { kind: 'user', userId: 'a', roles }, params: {}, query: {}, body: undefined } as never);

  it('combines CloudWatch signals with event data for the last hour; admin only', async () => {
    let window: string | undefined;
    const h = createAdminHandlers({ ...base, admin, activity: { read: async () => ({ signIns: 7, errorRate: 0.01 }) }, counts: async (from) => { window = from; return { registrations: 3, scans: 12 }; } });
    expect(await call(h, ['admin'])).toEqual({ windowMinutes: 60, signIns: 7, registrations: 3, scans: 12, openReports: 2, errorRate: 0.01 });
    expect(window).toBe('2026-03-14T09:00:00.000Z');
    await expect(call(h, ['organizer'])).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('still answers when CloudWatch is unavailable', async () => {
    const h = createAdminHandlers({ ...base, admin, activity: { read: async () => { throw new Error('AccessDenied'); } } });
    expect(await call(h, ['admin'])).toMatchObject({ signIns: 0, errorRate: 0, openReports: 2 });
  });
});
