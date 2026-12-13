import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AnalyticsAccess, AnalyticsService, PgAnalyticsRepository } from '../../../src/modules/analytics';
import type { Principal, Role } from '../../../src/shared/types';
import { createFixture, NOW } from './fixture';

type Fx = Awaited<ReturnType<typeof createFixture>>;
let fx: Fx;
let svc: AnalyticsService;

const as = (sub: string, ...roles: Role[]): Principal => ({ kind: 'user', userId: sub, roles });
const range = { timezone: 'UTC', granularity: 'day' as const };
const widget = <T = any>(d: { widgets: { id: string; data: unknown }[] }, id: string) => d.widgets.find((w) => w.id === id)!.data as T;

beforeAll(async () => {
  fx = await createFixture();
  svc = new AnalyticsService(new AnalyticsAccess(fx.db), new PgAnalyticsRepository(fx.db, () => NOW));
}, 60_000);
afterAll(() => fx.close());

describe('no-show definition', () => {
  it('counts only confirmed, valid-ticket, completed-event registrations without an entry record', async () => {
    const perf = (await svc.organizerDashboard(as('sub-org1', 'organizer'), range)).widgets.find((w) => w.id === 'event-performance')!.data as any[];
    const e1 = perf.find((e) => e.eventId === fx.e.e1);
    // s3 only: s4 has a revoked ticket, s5 cancelled, s6 waitlisted, s7 was admitted by a manual correction.
    expect(e1).toMatchObject({ confirmed: 4 + 1 - 0, attended: 3, noShows: 1 });
    expect(e1.attendancePct).toBe(60);
    expect(e1.noShowPct).toBe(20);
  });

  it('never counts upcoming or cancelled events as no-shows', async () => {
    const perf = (await svc.organizerDashboard(as('sub-org1', 'organizer'), range)).widgets.find((w) => w.id === 'event-performance')!.data as any[];
    for (const id of [fx.e.e2, fx.e.e3]) {
      const e = perf.find((x) => x.eventId === id);
      expect(e.noShows).toBe(0);
      expect(e.noShowPct).toBeNull();
    }
  });

  it('treats an approved manual correction as attendance and an exit-only record as none', async () => {
    const p = await svc.participants(as('sub-org1', 'organizer'), fx.e.e1, { limit: 50 });
    const status = Object.fromEntries(p.items.map((i) => [i.displayName, i.attendanceStatus]));
    expect(status['Student Seven']).toBe('attended');
    expect(status['=Student Three']).toBe('no_show');
    expect(status['Student Four']).toBe('not_applicable');
    expect(status['Student Five']).toBe('not_applicable');
    expect(p.items.find((i) => i.displayName === 'Student Seven')!.entryMethod).toBe('manual');
  });
});

describe('organizer dashboard', () => {
  it('reports lifecycle, tickets, attendance and trends for the organizer\'s own events only', async () => {
    const d = await svc.organizerDashboard(as('sub-org1', 'organizer'), range);
    expect(widget(d, 'events')).toMatchObject({ total: 3, completed: 1, upcoming: 1, cancelled: 1, published: 1 });
    const p = widget(d, 'participation');
    expect(p.registrations).toEqual({ confirmed: 7, waitlisted: 1, cancelled: 1 });
    expect(p.tickets).toMatchObject({ issued: 7, valid: 6, revoked: 1 });
    expect(p.attendance.attended).toBe(3);
    expect(p.noShows).toMatchObject({ count: 1, pct: 20 });
    expect(widget<any[]>(d, 'event-performance').map((e) => e.eventId)).not.toContain(fx.e.e4);
  });

  it('counts attendance once per registration in the trend', async () => {
    const d = await svc.organizerDashboard(as('sub-org1', 'organizer'), range);
    const trend = widget<{ value: number }[]>(d, 'attendance-trend');
    expect(trend.reduce((n, p) => n + p.value, 0)).toBe(3); // s1 has an exit record and s2 has two scans; neither inflates it
  });

  it('cuts day buckets in the requested time zone', async () => {
    const utc = widget<{ bucket: string; value: number }[]>(await svc.organizerDashboard(as('sub-org1', 'organizer'), range), 'registration-trend');
    const ist = widget<{ bucket: string; value: number }[]>(await svc.organizerDashboard(as('sub-org1', 'organizer'), { ...range, timezone: 'Asia/Kolkata' }), 'registration-trend');
    expect(utc.map((p) => p.bucket)).toContain('2026-06-14T00:00:00.000Z');
    expect(ist.map((p) => p.bucket)).toContain('2026-06-14T18:30:00.000Z'); // 15 June 00:00 IST
  });

  it('filters by date range', async () => {
    const d = await svc.organizerDashboard(as('sub-org1', 'organizer'), { ...range, from: '2026-06-14T00:00:00Z', to: '2026-06-16T00:00:00Z' });
    expect(widget<{ value: number }[]>(d, 'registration-trend').reduce((n, p) => n + p.value, 0)).toBe(1);
  });
});

describe('student dashboard', () => {
  it('shows only the student\'s own registrations, tickets and attendance', async () => {
    const d = await svc.studentDashboard(as('sub-s1', 'student'));
    expect(widget(d, 'summary')).toEqual({
      registrations: { total: 4, confirmed: 4, waitlisted: 0, cancelled: 0 },
      events: { upcoming: 1, past: 2, attended: 1, missed: 1 }, // missed: the other organizer's completed event E4
      tickets: { valid: 4, expired: 0, revoked: 0 },
    });
    const attended = widget<{ items: any[] }>(d, 'attendance-history').items;
    expect(attended.map((i) => i.eventId)).toEqual([fx.e.e1]);
    expect(JSON.stringify(d)).not.toContain('Student Two');
  });

  it('reports a missed event for a student who never entered a completed event', async () => {
    const d = await svc.studentDashboard(as('sub-s3', 'student'));
    expect(widget(d, 'summary').events).toMatchObject({ attended: 0, missed: 1 });
  });

  it('pages the history with a cursor', async () => {
    const first = await svc.studentHistory(as('sub-s1', 'student'), { limit: 2 });
    expect(first.items).toHaveLength(2);
    const second = await svc.studentHistory(as('sub-s1', 'student'), { limit: 2, cursor: first.nextCursor! });
    expect(second.items).toHaveLength(2);
    expect(new Set([...first.items, ...second.items].map((i) => i.registrationId)).size).toBe(4);
    expect(second.nextCursor).toBeNull();
  });

  it('reports ticket status per registration', async () => {
    const h = await svc.studentHistory(as('sub-s1', 'student'), { limit: 10 });
    expect(h.items.every((i) => i.ticketStatus === 'valid')).toBe(true);
    const upcoming = h.items.find((i) => i.eventId === fx.e.e2)!;
    expect(upcoming.attendanceStatus).toBe('upcoming');
  });
});

describe('gate reports', () => {
  it('separates attempts, successful scans, rejections, duplicates and entries', async () => {
    const rep = await svc.gateReport(as('sub-org1', 'organizer'), fx.e.e1, range);
    const north = rep.gates.find((g) => g.name === 'North')!;
    const south = rep.gates.find((g) => g.name === 'South')!;
    expect(north).toMatchObject({ entries: 1, uniqueEntrants: 1, exits: 1, scanAttempts: 4, successfulScans: 3, duplicateScans: 1, rejectedScans: 0 });
    expect(south).toMatchObject({ entries: 2, uniqueEntrants: 2, scanAttempts: 2, successfulScans: 1, rejectedScans: 1 });
    // entries come from attendance records: 3 accepted scans at North do not mean 3 entries
    expect(north.entries).toBeLessThan(north.successfulScans);
  });

  it('reports offline synchronisation statistics', async () => {
    const south = (await svc.gateReport(as('sub-org1', 'organizer'), fx.e.e1, range)).gates.find((g) => g.name === 'South')!;
    expect(south.offline).toMatchObject({ scans: 1, localDecisionMismatches: 0, maxSyncLagSeconds: 3600, avgSyncLagSeconds: 3600 });
  });

  it('applies the time filter to scans and entries', async () => {
    const rep = await svc.gateReport(as('sub-org1', 'organizer'), fx.e.e1, { ...range, from: '2026-06-10T11:30:00Z', to: '2026-06-10T13:00:00Z' });
    expect(rep.gates.find((g) => g.name === 'North')).toMatchObject({ scanAttempts: 1, entries: 0, exits: 1 });
    expect(rep.gates.find((g) => g.name === 'South')).toMatchObject({ scanAttempts: 0, entries: 0 });
  });

  it('reports the conflict count and an hourly entry trend', async () => {
    const rep = await svc.gateReport(as('sub-org1', 'organizer'), fx.e.e1, { timezone: 'UTC', granularity: 'hour', from: '2026-06-10T00:00:00Z', to: '2026-06-11T00:00:00Z' });
    expect(rep.offlineConflicts).toBe(1);
    expect(rep.trend.some((t) => t.bucket === '2026-06-10T09:00:00.000Z' && t.entries === 1)).toBe(true);
  });
});

describe('scan conflicts', () => {
  it('lists scans, gate and device for an organizer\'s own events, without touching another organizer\'s', async () => {
    const page = await svc.conflicts(as('sub-org1', 'organizer'), { limit: 25 });
    expect(page.items.map((i) => i.id).sort()).toEqual([fx.c.open, fx.c.resolved].sort());
    const open = page.items.find((i) => i.id === fx.c.open)!;
    expect(open).toMatchObject({ kind: 'offline_double_entry', status: 'open', eventId: fx.e.e1, ticketId: fx.r.s2.ticketId });
    expect(open.scans.map((s) => s.gateName).sort()).toEqual(['North', 'South']);
    expect(open.scans.find((s) => s.method === 'qr_offline')).toMatchObject({ deviceName: 'Scanner B', localResult: 'accepted' });
  });

  it('keeps the recorded resolution and does not resolve anything itself', async () => {
    const page = await svc.conflicts(as('sub-org1', 'organizer'), { limit: 25, status: 'resolved' });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]!.resolution).toMatchObject({ resolvedBy: fx.u.org1, note: 'Re-scan, same person' });
    expect(page.items[0]!.history.map((h) => h.action)).toEqual(['detected', 'resolved']);
    const open = await fx.pg.query<{ status: string }>('SELECT status FROM scan_conflicts WHERE id = $1', [fx.c.open]);
    expect(open.rows[0]!.status).toBe('open');
  });

  it('filters by gate, kind and date and pages with a cursor', async () => {
    const p = as('sub-org1', 'organizer');
    expect((await svc.conflicts(p, { limit: 25, gateId: fx.g.g2 })).items.map((i) => i.id)).toEqual([fx.c.open]);
    expect((await svc.conflicts(p, { limit: 25, kind: 'duplicate_entry' })).items.map((i) => i.id)).toEqual([fx.c.resolved]);
    expect((await svc.conflicts(p, { limit: 25, from: '2026-06-10T10:20:00Z' })).items.map((i) => i.id)).toEqual([fx.c.open]);
    const first = await svc.conflicts(p, { limit: 1 });
    const second = await svc.conflicts(p, { limit: 1, cursor: first.nextCursor! });
    expect([first.items[0]!.id, second.items[0]!.id].sort()).toEqual([fx.c.open, fx.c.resolved].sort());
    expect(second.nextCursor).toBeNull();
  });

  it('lets administrators see every event and filter by event', async () => {
    const admin = as('sub-admin', 'admin');
    expect((await svc.conflicts(admin, { limit: 25 })).items).toHaveLength(3);
    expect((await svc.conflicts(admin, { limit: 25, eventId: fx.e.e4 })).items.map((i) => i.id)).toEqual([fx.c.other]);
  });
});

describe('organizer growth', () => {
  it('reports followers, growth and event performance', async () => {
    const f = await svc.followerStats(as('sub-org1', 'organizer'), fx.org1, { ...range, from: '2026-06-01T00:00:00Z', to: '2026-06-30T00:00:00Z' });
    expect(f.totalFollowers).toBe(3);
    expect(f.growth).toEqual({ followersAtStart: 1, newFollowers: 2, followersAtEnd: 3 });
    expect(f.series.map((p) => p.cumulative)).toEqual([2, 3]);
    expect(f.profileEngagement).toEqual([{ kind: 'organizer_profile_viewed', count: 1 }]);
    expect(f.registrations).toEqual({ total: 9, confirmed: 7 });
    expect(f.notes.join(' ')).toMatch(/Unfollows are not recorded/);
  });
});

describe('assistant analytics', () => {
  it('does not count an unanswered reply as answered', async () => {
    const a = await svc.assistantStats(as('sub-org1', 'organizer'), range);
    expect(a.conversations).toBe(2);
    expect(a.questions).toBe(3);
    expect(a.replies).toEqual({ total: 3, answered: 2, unanswered: 1, unknown: 0 });
    expect(a.grounding).toEqual({ groundedAnswers: 1, groundedPct: 50 });
    expect(a.unansweredQuestions).toEqual([{ status: 'open', count: 1, forwardedToOrganizer: 1 }]);
    expect(a.feedback).toEqual({ helpful: 1, notHelpful: 0 });
  });

  it('groups frequent questions on normalised text and never returns another organizer\'s questions', async () => {
    const a = await svc.assistantStats(as('sub-org1', 'organizer'), range);
    expect(a.frequentQuestions).toEqual([{ question: 'when does it start?', count: 2, events: 1 }]);
    expect(JSON.stringify(a)).not.toContain('Secret question');
    expect(a.perEvent.map((e) => e.eventId)).toEqual([fx.e.e1]);
  });

  it('lists unanswered questions without the asker', async () => {
    const page = await svc.unanswered(as('sub-org1', 'organizer'), { limit: 10 });
    expect(page.items).toHaveLength(1);
    expect(Object.keys(page.items[0]!).sort()).toEqual(['askedAt', 'eventId', 'eventTitle', 'forwardedAt', 'id', 'question', 'status']);
  });
});

describe('faculty reporting', () => {
  it('summarises only assigned events', async () => {
    const d = await svc.facultyDashboard(as('sub-fac', 'faculty'), range);
    const events = widget<any[]>(d, 'events');
    expect(events.map((e) => e.eventId)).toEqual([fx.e.e1]);
    expect(events[0]).toMatchObject({ confirmed: 5, attended: 3, noShows: 1, attendancePct: 60, noShowPct: 20 });
    expect(JSON.stringify(d)).not.toMatch(/ticket|waitlist/i);
  });

  it('exports attendance as CSV without email addresses and neutralises formulas', async () => {
    const csv = await svc.attendanceCsv(as('sub-fac', 'faculty'), fx.e.e1, {});
    expect(csv.split('\r\n')[0]).toBe('registration_id,name,enrollment_no,ticket_type,registration_status,ticket_status,attendance_status,first_entry_at,entry_method');
    expect(csv).toContain("'=Student Three");
    expect(csv).not.toContain('@');
    const noShows = await svc.attendanceCsv(as('sub-fac', 'faculty'), fx.e.e1, { status: 'no_show' });
    expect(noShows.trim().split('\r\n')).toHaveLength(2);
  });
});

describe('admin platform analytics', () => {
  it('aggregates users, organizers, events, participation, scans, conflicts and chatbot usage', async () => {
    const d = await svc.adminDashboard(as('sub-admin', 'admin'), { ...range, activeWindowDays: 30 });
    expect(widget(d, 'users')).toMatchObject({ total: 12, active: 11, suspended: 1 });
    expect(widget<any>(d, 'users').byRole.find((r: any) => r.role === 'student')).toMatchObject({ active: 7 });
    expect(widget(d, 'organizers')).toEqual({ total: 2, verified: 1 });
    expect(widget<any>(d, 'events')).toMatchObject({ total: 4, byStatus: { completed: 2, upcoming: 1, cancelled: 1 } });
    expect(widget(d, 'participation').attendance.attended).toBe(3);
    expect(widget(d, 'participation').noShows).toMatchObject({ count: 2, pct: 33.33 }); // s3 plus s1 in the other organizer's event
    expect(widget<any[]>(d, 'open-conflicts')).toEqual([{ kind: 'offline_double_entry', count: 1 }, { kind: 'wrong_gate', count: 1 }]);
    expect(widget<any[]>(d, 'scan-outcomes').find((o) => o.result === 'accepted')!.count).toBe(4);
    expect(widget(d, 'assistant')).toMatchObject({ conversations: 3, questions: 4 });
  });

  it('defines active users by a recorded action inside the window', async () => {
    const wide = widget<any>(await svc.adminDashboard(as('sub-admin', 'admin'), { ...range, activeWindowDays: 365 }), 'active-users');
    const narrow = widget<any>(await svc.adminDashboard(as('sub-admin', 'admin'), { ...range, activeWindowDays: 1 }), 'active-users');
    expect(wide.windowDays).toBe(365);
    expect(wide.count).toBeGreaterThan(narrow.count);
    expect(narrow.count).toBe(1); // only s3 registered within the day before NOW
  });

  it('refuses non-administrators', async () => {
    await expect(svc.adminDashboard(as('sub-org1', 'organizer'), { ...range, activeWindowDays: 30 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('event metric series', () => {
  it('serves every declared metric from real data', async () => {
    const p = as('sub-org1', 'organizer');
    const metrics = ['registrations', 'tickets', 'attendance', 'no-shows', 'gates', 'scan-conflicts', 'engagement', 'assistant'] as const;
    const out = Object.fromEntries(await Promise.all(metrics.map(async (m) => [m, (await svc.eventMetric(p, fx.e.e1, m, range)).points] as const)));
    expect(out['registrations']!.reduce((n, x) => n + x.value, 0)).toBe(7);
    expect(out['attendance']!.reduce((n, x) => n + x.value, 0)).toBe(3);
    expect(out['no-shows']).toEqual([{ bucket: '2026-06-10T17:00:00.000Z', value: 1, dimension: 'General' }]);
    expect(out['gates']!.reduce((n, x) => n + x.value, 0)).toBe(3);
    expect(out['scan-conflicts']!.reduce((n, x) => n + x.value, 0)).toBe(2);
    expect(out['engagement']!.map((x) => x.dimension).sort()).toEqual(['event_viewed', 'organizer_profile_viewed']);
    expect(out['assistant']!.find((x) => x.dimension === 'unanswered')!.value).toBe(1);
  });

  it('returns no no-shows for an event that has not completed', async () => {
    expect((await svc.eventMetric(as('sub-org1', 'organizer'), fx.e.e2, 'no-shows', range)).points).toEqual([]);
  });
});
