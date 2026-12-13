import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backends } from '../../api/helpers/flow-app';
import type { Flow } from '../../api/helpers/flow-app';
import { bucketOf, createDdbAnalyticsHandlers } from '../../../src/modules/analytics/ddb-flow';

const ORG = '392e2468-f041-7027-01b6-898da6f890ff'; // flow-app ALICE
const FACULTY = '44444444-4444-4444-8444-444444444444';
const range = { timezone: 'UTC', granularity: 'day' as const };

describe('analytics on the DynamoDB table (memory store)', () => {
  let f: Flow;
  let h: ReturnType<typeof createDdbAnalyticsHandlers>;
  let eventId: string, gateIds: string[];
  const files = new Map<string, string>();
  const saved = new Map<string, any>();
  const as = (userId: string, roles: string[]) => ({ kind: 'user' as const, userId, roles });
  const call = (op: string, principal: unknown, params: Record<string, string> = {}, query: Record<string, unknown> = {}) => h[op]!({ principal, params, query, body: undefined } as never);

  beforeAll(async () => {
    f = await backends[0]!.start();
    h = createDdbAnalyticsHandlers({
      store: f.store, registrations: { listForEvent: async () => [], listMine: async () => [], getTicket: async () => null }, now: () => f.clock.now,
      exports: { put: async (k, csv) => { files.set(k, csv); }, save: async (x) => { saved.set(x.id, x); }, get: async (id) => saved.get(id) ?? null, downloadUrl: (k) => `https://files.test/${k}` },
    });
    ({ eventId, gateIds } = await f.seed(['ana@example.edu', 'ben@example.edu', 'cy@example.edu']));
    const dev = await f.device(gateIds[0]!);
    for (const who of ['ana@example.edu', 'ben@example.edu']) await f.call('POST', '/v1/scans', dev, f.scan(f.tok(who)));
    await f.call('POST', '/v1/scans', dev, f.scan(f.tok('ana@example.edu'))); // duplicate
    await f.store.updateEvent(eventId, { facultyIds: [FACULTY], endsAt: '2026-03-14T08:00:00.000Z' }); // ended before the test clock
  });
  afterAll(() => f.stop());

  it('reports attendance and no-shows per participant, and the same rows as CSV', async () => {
    const rows = ((await call('analytics.participantReport', as(ORG, ['organizer']), { eventId }, { limit: 50 })) as { items: unknown }).items as { displayName: string; attendanceStatus: string; entryMethod: string | null }[];
    expect(Object.fromEntries(rows.map((r) => [r.displayName, r.attendanceStatus]))).toEqual({ ana: 'attended', ben: 'attended', cy: 'no_show' });
    expect(rows.find((r) => r.displayName === 'ana')!.entryMethod).toBe('qr_online');
    const csv = await call('analytics.attendanceCsv', as(ORG, ['organizer']), { eventId }, { status: 'no_show' }) as string;
    expect(csv.split(/\r?\n/)[0]).toBe('registration_id,name,enrollment_no,ticket_type,registration_status,ticket_status,attendance_status,first_entry_at,entry_method');
    expect(csv).toContain(',cy,');
    expect(csv).not.toContain(',ana,');
  });

  it('gate report counts entries, duplicates and a per-gate trend', async () => {
    const r = await call('analytics.gateReport', as(ORG, ['organizer']), { eventId }, range) as { gates: { gateId: string; entries: number; duplicateScans: number; uniqueEntrants: number }[]; trend: { entries: number }[] };
    expect(r.gates.find((g) => g.gateId === gateIds[0])).toMatchObject({ entries: 2, uniqueEntrants: 2, duplicateScans: 1 });
    expect(r.trend.reduce((n, p) => n + p.entries, 0)).toBe(2);
  });

  it('faculty read assigned events only, and only attendance metrics; others get 404', async () => {
    expect((await call('analytics.eventMetric', as(FACULTY, ['faculty']), { eventId, metric: 'attendance' }, range) as { points: { value: number }[] }).points[0]!.value).toBe(2);
    await expect(call('analytics.eventMetric', as(FACULTY, ['faculty']), { eventId, metric: 'scan-conflicts' }, range)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(call('analytics.gateReport', as('55555555-5555-4555-8555-555555555555', ['faculty']), { eventId }, range)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(call('analytics.participantReport', as('22222222-2222-4222-8222-222222222222', ['organizer']), { eventId }, { limit: 5 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const dash = await call('analytics.facultyDashboard', as(FACULTY, ['faculty'])) as { widgets: { id: string; data: { attended: number; noShows: number } }[] };
    expect(dash.widgets[0]!.data).toMatchObject({ attended: 2, noShows: 1 });
  });

  it('organizer and admin dashboards total across events; admin-only for the platform view', async () => {
    const org = await call('analytics.organizerDashboard', as(ORG, ['organizer']), {}, range) as { widgets: { id: string; data: { confirmed: number; attended: number } }[] };
    expect(org.widgets[0]!.data).toMatchObject({ confirmed: 3, attended: 2 });
    await expect(call('analytics.adminDashboard', as(ORG, ['organizer']), {}, range)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await call('analytics.adminDashboard', as('a', ['admin']), {}, range) as { widgets: unknown[] }).widgets.length).toBeGreaterThan(0);
  });

  it('volunteer dashboard shows only the gates the volunteer is assigned to', async () => {
    const VOL = '66666666-6666-4666-8666-666666666666';
    await f.call('PUT', `/v1/gates/${gateIds[0]}/volunteers/${VOL}`, f.alice);
    const dash = await call('analytics.volunteerDashboard', as(VOL, ['volunteer'])) as { widgets: { id: string; data: any }[] };
    expect(dash.widgets[0]!.data).toMatchObject({ gates: 1, entries: 2 });
    expect(dash.widgets[1]!.data).toHaveLength(1);
  });

  it('exports an attendance CSV the requester can fetch again; others cannot', async () => {
    const made = await h['analytics.createExport']!({ principal: as(ORG, ['organizer']), params: {}, query: {}, body: { type: 'attendance', eventId } } as never) as { id: string; status: string; downloadUrl: string };
    expect(made).toMatchObject({ status: 'ready' });
    expect([...files.values()][0]).toContain(',cy,');
    expect(await call('analytics.getExport', as(ORG, ['organizer']), { exportId: made.id })).toMatchObject({ id: made.id, downloadUrl: made.downloadUrl });
    await expect(call('analytics.getExport', as(FACULTY, ['faculty']), { exportId: made.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(h['analytics.createExport']!({ principal: as(ORG, ['organizer']), params: {}, query: {}, body: { type: 'engagement' } } as never)).rejects.toMatchObject({ code: 'UNPROCESSABLE' });
  });

  it('cuts day buckets in the requested time zone', () => {
    expect(bucketOf('2026-03-14T20:30:00Z', 'Asia/Kolkata', 'day')).toBe('2026-03-14T18:30:00.000Z'); // 02:00 on the 15th in IST
    expect(bucketOf('2026-03-14T20:30:00Z', 'UTC', 'hour')).toBe('2026-03-14T20:00:00.000Z');
  });
});
