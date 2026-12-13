import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AnalyticsAccess, AnalyticsService, PgAnalyticsRepository } from '../../../src/modules/analytics';
import type { Principal, Role } from '../../../src/shared/types';
import { createFixture, NOW } from './fixture';

// Each scenario changes the fabricated data inside a transaction and rolls it back, so scenarios cannot affect each other.
type Fx = Awaited<ReturnType<typeof createFixture>>;
let fx: Fx;
let svc: AnalyticsService;

const as = (sub: string, ...roles: Role[]): Principal => ({ kind: 'user', userId: sub, roles });
const org1 = as('sub-org1', 'organizer');
const admin = as('sub-admin', 'admin');
const range = { timezone: 'UTC', granularity: 'day' as const };
const widget = <T = any>(d: { widgets: { id: string; data: unknown }[] }, id: string) => d.widgets.find((w) => w.id === id)!.data as T;

async function scenario(fn: () => Promise<void>) {
  await fx.pg.exec('BEGIN');
  try { await fn(); } finally { await fx.pg.exec('ROLLBACK'); }
}
const participation = async () => widget<any>(await svc.organizerDashboard(org1, range), 'participation');
const e1 = async () => (widget<any[]>(await svc.organizerDashboard(org1, range), 'event-performance')).find((e) => e.eventId === fx.e.e1);

beforeAll(async () => {
  fx = await createFixture();
  svc = new AnalyticsService(new AnalyticsAccess(fx.db), new PgAnalyticsRepository(fx.db, () => NOW));
}, 60_000);
afterAll(() => fx.close());

describe('tickets', () => {
  it('does not count the still-valid ticket of a cancelled registration as valid or active', () => scenario(async () => {
    const before = await participation();
    await fx.pg.query(`UPDATE registrations SET status = 'cancelled', cancelled_at = $2 WHERE id = $1`, [fx.r.s1e2.reg, NOW]); // ticket row stays 'valid'
    const after = await participation();
    expect(after.tickets.valid).toBe(before.tickets.valid - 1);
    expect(after.tickets.active).toBe(before.tickets.active - 1);
    expect(after.tickets.issued).toBe(before.tickets.issued); // issuance history is unchanged
    const h = await svc.studentHistory(as('sub-s1', 'student'), { limit: 10 });
    expect(h.items.find((i) => i.eventId === fx.e.e2)!.ticketStatus).not.toBe('valid');
    expect((widget<any>(await svc.studentDashboard(as('sub-s1', 'student')), 'summary')).tickets.valid).toBe(3);
  }));

  it('does not count a revoked ticket as valid and removes its holder from no-shows', () => scenario(async () => {
    const before = await participation();
    await fx.pg.query(`UPDATE tickets SET status = 'revoked', revoked_at = $2 WHERE id = $1`, [fx.r.s3.ticketId, NOW]);
    const after = await participation();
    expect(after.tickets.valid).toBe(before.tickets.valid - 1);
    expect(after.tickets.revoked).toBe(before.tickets.revoked + 1);
    expect(after.noShows.count).toBe(before.noShows.count - 1);
  }));
});

describe('no-shows', () => {
  it('produces none for an upcoming event, and appears only once it is completed', () => scenario(async () => {
    expect((await svc.eventMetric(org1, fx.e.e2, 'no-shows', range)).points).toEqual([]);
    await fx.pg.query(`UPDATE events SET status = 'completed', starts_at = '2026-06-13T09:00Z', ends_at = '2026-06-13T17:00Z' WHERE id = $1`, [fx.e.e2]);
    expect((await svc.eventMetric(org1, fx.e.e2, 'no-shows', range)).points.map((p) => p.value)).toEqual([1]);
  }));

  it('does not count an ongoing or ended-but-not-completed event', () => scenario(async () => {
    await fx.pg.query(`UPDATE events SET starts_at = '2026-06-15T09:00Z', ends_at = '2026-06-15T17:00Z' WHERE id = $1`, [fx.e.e2]); // ongoing at NOW
    const p = await svc.participants(org1, fx.e.e2, { limit: 10 });
    expect(p.items.map((i) => i.attendanceStatus)).toEqual(['in_progress']);
    await fx.pg.query(`UPDATE events SET starts_at = '2026-06-14T09:00Z', ends_at = '2026-06-14T17:00Z' WHERE id = $1`, [fx.e.e2]); // ended, still 'published'
    expect((await svc.participants(org1, fx.e.e2, { limit: 10 })).items.map((i) => i.attendanceStatus)).toEqual(['awaiting_completion']);
    expect((await participation()).noShows.count).toBe(1);
  }));

  it('excludes a cancelled event even if it had passed', () => scenario(async () => {
    expect((await svc.participants(org1, fx.e.e3, { limit: 10 })).items.map((i) => i.attendanceStatus)).toEqual(['not_applicable']);
    await fx.pg.query(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [fx.e.e1]);
    const after = await participation();
    expect(after.noShows.count).toBe(0);
    expect(after.attendance.attended).toBe(0);
  }));

  it('moves a no-show to attended when an approved manual correction is recorded', () => scenario(async () => {
    await fx.pg.query(
      `INSERT INTO attendance_records (event_id, registration_id, gate_id, direction, method, marked_by, manual_reason, occurred_at)
       VALUES ($1, $2, $3, 'entry', 'manual', $4, 'Signed the paper register', '2026-06-10T11:30:00Z')`, [fx.e.e1, fx.r.s3.reg, fx.g.g1, fx.u.org1]);
    expect(await e1()).toMatchObject({ attended: 4, noShows: 0, noShowPct: 0 });
  }));
});

describe('scans and attendance', () => {
  it('does not let duplicate or rejected scans change attendance', () => scenario(async () => {
    const before = await e1();
    for (const result of ['duplicate', 'duplicate', 'expired', 'invalid_signature', 'wrong_gate']) {
      await fx.pg.query(
        `INSERT INTO scan_events (scan_id, event_id, gate_id, device_id, ticket_id, direction, method, result, scanned_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, 'entry', 'qr_online', $5, '2026-06-10T10:20:00Z')`, [fx.e.e1, fx.g.g1, fx.d.d1, fx.r.s3.ticketId, result]);
    }
    expect(await e1()).toMatchObject({ attended: before.attended, noShows: before.noShows });
    const north = (await svc.gateReport(org1, fx.e.e1, range)).gates.find((g) => g.name === 'North')!;
    expect(north).toMatchObject({ entries: 1, duplicateScans: 3, rejectedScans: 3 });
  }));

  it('counts a person once when offline sync records the same ticket accepted at two gates', () => scenario(async () => {
    // The North scan for s2 (accepted online while South was offline) now also produced an attendance record.
    const dupScan = await fx.pg.query<{ id: string }>(`SELECT id FROM scan_events WHERE gate_id = $1 AND ticket_id = $2 AND result = 'accepted'`, [fx.g.g1, fx.r.s2.ticketId]);
    await fx.pg.query(
      `INSERT INTO attendance_records (event_id, registration_id, ticket_id, gate_id, scan_event_id, direction, method, occurred_at)
       VALUES ($1, $2, $3, $4, $5, 'entry', 'qr_online', '2026-06-10T09:45:00Z')`, [fx.e.e1, fx.r.s2.reg, fx.r.s2.ticketId, fx.g.g1, dupScan.rows[0]!.id]);
    expect(await e1()).toMatchObject({ attended: 3 });
    const trend = (await svc.eventMetric(org1, fx.e.e1, 'attendance', range)).points;
    expect(trend.reduce((n, p) => n + p.value, 0)).toBe(3);
    const rep = await svc.gateReport(org1, fx.e.e1, range);
    expect(rep.gates.find((g) => g.name === 'North')).toMatchObject({ entries: 2, uniqueEntrants: 2 }); // per-gate rows still show both admissions
  }));
});

describe('scan conflicts', () => {
  it('drops a conflict from the open report once it is resolved, and keeps it in the full list', () => scenario(async () => {
    const open = async (p: Principal) => (await svc.conflicts(p, { limit: 25, status: 'open' })).items.map((i) => i.id);
    expect(await open(org1)).toEqual([fx.c.open]);
    expect(widget<any[]>(await svc.adminDashboard(admin, { ...range, activeWindowDays: 30 }), 'open-conflicts').reduce((n, x) => n + x.count, 0)).toBe(2);
    await fx.pg.query(`UPDATE scan_conflicts SET status = 'resolved', resolved_by = $2, resolved_at = $3, resolution_note = 'Same person, two gates' WHERE id = $1`, [fx.c.open, fx.u.org1, NOW]);
    expect(await open(org1)).toEqual([]);
    expect(widget<any[]>(await svc.adminDashboard(admin, { ...range, activeWindowDays: 30 }), 'open-conflicts').reduce((n, x) => n + x.count, 0)).toBe(1);
    expect((await svc.conflicts(org1, { limit: 25 })).items.map((i) => i.id)).toContain(fx.c.open);
  }));

  it('shows a new unresolved conflict in the organizer, admin and gate reports', () => scenario(async () => {
    await fx.pg.query(`INSERT INTO scan_conflicts (event_id, kind, detected_at) VALUES ($1, 'offline_double_entry', '2026-06-10T12:30:00Z')`, [fx.e.e1]);
    expect((await svc.conflicts(org1, { limit: 25, status: 'open' })).items).toHaveLength(2);
    expect((await svc.conflicts(admin, { limit: 25, status: 'open' })).items).toHaveLength(3);
    expect((await svc.gateReport(org1, fx.e.e1, range)).offlineConflicts).toBe(2);
    expect((await svc.conflicts(as('sub-org2', 'organizer'), { limit: 25, status: 'open' })).items.map((i) => i.eventId)).toEqual([fx.e.e4]);
  }));
});

describe('followers', () => {
  it('reports only recorded follows: a new follow appears, an organizer without follows reports zero', () => scenario(async () => {
    const before = await svc.followerStats(org1, fx.org1, range);
    await fx.pg.query(`INSERT INTO organizer_followers (organizer_id, user_id, followed_at) VALUES ($1, $2, '2026-06-14T08:00:00Z')`, [fx.org1, fx.u.s4]);
    const after = await svc.followerStats(org1, fx.org1, range);
    expect(after.totalFollowers).toBe(before.totalFollowers + 1);
    expect(after.series.at(-1)).toEqual({ bucket: '2026-06-14T00:00:00.000Z', newFollowers: 1, cumulative: 4 });
    const none = await svc.followerStats(as('sub-org2', 'organizer'), fx.org2, range);
    expect(none).toMatchObject({ totalFollowers: 0, series: [], profileEngagement: [], growth: { followersAtStart: null, newFollowers: 0, followersAtEnd: 0 } });
  }));
});

describe('assistant', () => {
  it('counts actual conversations and questions', () => scenario(async () => {
    const before = await svc.assistantStats(org1, range);
    const conv = await fx.pg.query<{ id: string }>(`INSERT INTO assistant_conversations (event_id, user_id, created_at) VALUES ($1, $2, '2026-06-09T12:00Z') RETURNING id`, [fx.e.e1, fx.u.s3]);
    expect((await svc.assistantStats(org1, range)).conversations).toBe(before.conversations); // a conversation with no messages has no usage
    await fx.pg.query(`INSERT INTO assistant_messages (conversation_id, event_id, role, content, created_at) VALUES ($1, $2, 'user', 'Where is the venue?', '2026-06-09T12:01Z')`, [conv.rows[0]!.id, fx.e.e1]);
    const after = await svc.assistantStats(org1, range);
    expect(after).toMatchObject({ conversations: before.conversations + 1, questions: before.questions + 1 });
  }));

  it('follows the real review status of unanswered questions', () => scenario(async () => {
    await fx.pg.query(`UPDATE unanswered_questions SET status = 'answered', answer = 'Yes, lot B', answered_by = $1`, [fx.u.org1]);
    const a = await svc.assistantStats(org1, range);
    expect(a.unansweredQuestions).toEqual([{ status: 'answered', count: 1, forwardedToOrganizer: 1 }]);
    expect((await svc.unanswered(org1, { limit: 10, status: 'open' })).items).toEqual([]);
    // The assistant's own reply is still recorded as unanswered: answering later does not rewrite history.
    expect(a.replies.unanswered).toBe(1);
  }));
});
