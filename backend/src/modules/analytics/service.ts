import { AppError } from '../../shared';
import type { Principal } from '../../shared/types';
import type { z } from 'zod';
import { EventAccess as AnalyticsAccess } from '../../shared/event-access';
import { toCsv } from './csv';
import type { PgAnalyticsRepository, Range } from './pg-repository';
import type * as s from './schemas';

type RangeQuery = { from?: string; to?: string; timezone: string; granularity: 'hour' | 'day' };
type Widget = z.infer<typeof s.DashboardSchema>['widgets'][number];
type Metric = (typeof s.ANALYTICS_METRICS)[number];

const MAX_CSV_ROWS = 20_000;
/** Faculty see attendance outcomes only: no ticket, conflict, engagement or assistant data. */
const FACULTY_METRICS: ReadonlySet<Metric> = new Set(['registrations', 'attendance', 'no-shows', 'gates']);

const toRange = (q: RangeQuery): Range => ({
  from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined, timezone: q.timezone, granularity: q.granularity,
});
const stat = (id: string, title: string, data: unknown): Widget => ({ id, title, kind: 'stat', data });
const table = (id: string, title: string, data: unknown): Widget => ({ id, title, kind: 'table', data });
const series = (id: string, title: string, data: unknown): Widget => ({ id, title, kind: 'series', data });

/** Authorization first, then aggregation. Handlers stay thin; every report passes through here. */
export class AnalyticsService {
  constructor(private readonly access: AnalyticsAccess, private readonly repo: PgAnalyticsRepository) {}

  // ---- dashboards -------------------------------------------------------------------------------------------

  async studentDashboard(principal: Principal | null) {
    const a = await this.access.actor(principal);
    const [summary, upcoming, past, attended, history] = await Promise.all([
      this.repo.studentSummary(a.userId),
      this.repo.studentRegistrations(a.userId, { timeline: 'current', limit: 25 }),
      this.repo.studentRegistrations(a.userId, { timeline: 'past', limit: 25 }),
      this.repo.studentRegistrations(a.userId, { status: 'attended', limit: 25 }),
      this.repo.studentRegistrations(a.userId, { limit: 10 }),
    ]);
    return {
      role: 'student' as const,
      widgets: [
        stat('summary', 'Registrations, attendance and tickets', summary),
        table('upcoming', 'Upcoming registered events', upcoming),
        table('past', 'Past registered events', past),
        table('attendance-history', 'Events attended', attended),
        table('recent-registrations', 'Latest registrations with ticket and attendance status', history),
      ],
    };
  }

  async studentHistory(principal: Principal | null, q: z.infer<typeof s.StudentHistoryQuery>) {
    const a = await this.access.actor(principal);
    return this.repo.studentRegistrations(a.userId, { status: q.status, limit: q.limit, cursor: q.cursor });
  }

  async organizerDashboard(principal: Principal | null, q: RangeQuery) {
    const a = await this.access.actor(principal);
    const scope = await this.access.eventScope(a, undefined, ['organizer']);
    const r = toRange(q);
    const [lifecycle, { totals, performance: perf }, regTrend, attTrend] = await Promise.all([
      this.repo.lifecycle(scope, r), this.repo.overview(scope, r), this.repo.registrationTrend(scope, r), this.repo.attendanceTrend(scope, r),
    ]);
    return {
      role: 'organizer' as const,
      widgets: [
        stat('events', 'Events by lifecycle', lifecycle),
        stat('participation', 'Registrations, tickets, attendance and no-shows', totals),
        table('event-performance', 'Event-wise performance (latest 50 by start date)', perf),
        series('registration-trend', 'Confirmed registrations over time', regTrend),
        series('attendance-trend', 'First entries over time', attTrend),
      ],
    };
  }

  async facultyDashboard(principal: Principal | null, q: RangeQuery) {
    const a = await this.access.actor(principal);
    const scope = await this.access.eventScope(a, undefined, ['faculty']);
    const r = toRange(q);
    const { totals, performance: perf } = await this.repo.overview(scope, r);
    return {
      role: 'faculty' as const,
      widgets: [
        stat('attendance', 'Attendance and no-shows for assigned events', { registrations: totals.registrations.confirmed, attendance: totals.attendance, noShows: totals.noShows }),
        table('events', 'Assigned events', perf.map((e) => ({
          eventId: e.eventId, title: e.title, eventStatus: e.status, confirmed: e.confirmed, attended: e.attended, noShows: e.noShows,
          attendancePct: e.attendancePct, noShowPct: e.noShowPct,
        } satisfies z.infer<typeof s.AttendanceSummary>))),
      ],
    };
  }

  async adminDashboard(principal: Principal | null, q: RangeQuery & { activeWindowDays: number }) {
    const a = await this.access.actor(principal);
    if (!a.isAdmin) throw new AppError('FORBIDDEN', 'Administrator access required.');
    const p = await this.repo.platform(toRange(q), q.activeWindowDays);
    return {
      role: 'admin' as const,
      widgets: [
        stat('users', 'Users', p.users),
        stat('active-users', 'Active users', p.activeUsers),
        stat('organizers', 'Organizers', { total: p.organizers.total, verified: p.organizers.verified }),
        series('organizer-growth', 'New organizers over time', p.organizers.growth),
        stat('events', 'Events by lifecycle status', p.events),
        stat('participation', 'Registrations, tickets, attendance and no-shows', { registrations: p.registrations, tickets: p.tickets, attendance: p.attendance, noShows: p.noShows }),
        table('scan-outcomes', 'Scan outcomes in range', p.scanOutcomes),
        table('open-conflicts', 'Open scan conflicts by kind', p.openScanConflicts),
        stat('assistant', 'Chatbot usage', p.assistant),
        series('registration-trend', 'Confirmed registrations over time', p.trends.registrations),
        series('entry-trend', 'First and repeat entries over time', p.trends.entries),
        series('new-users', 'New users over time', p.trends.newUsers),
        series('assistant-questions', 'Chatbot questions over time', p.trends.assistantQuestions),
      ],
    };
  }

  // ---- per-event reports --------------------------------------------------------------------------------------

  async eventMetric(principal: Principal | null, eventId: string, metric: Metric, q: RangeQuery) {
    const a = await this.access.actor(principal);
    await this.access.assertEvent(a, eventId, FACULTY_METRICS.has(metric) ? ['organizer', 'faculty', 'admin'] : ['organizer', 'admin']);
    const r = toRange(q);
    return this.repo.series(eventId, metric, r);
  }

  async gateReport(principal: Principal | null, eventId: string, q: RangeQuery) {
    const a = await this.access.actor(principal);
    await this.access.assertEvent(a, eventId, ['organizer', 'faculty', 'admin']);
    return this.repo.gateReport(eventId, toRange(q));
  }

  async participants(principal: Principal | null, eventId: string, q: z.infer<typeof s.ParticipantsQuery>) {
    const a = await this.access.actor(principal);
    await this.access.assertEvent(a, eventId, ['organizer', 'faculty', 'admin']);
    return this.repo.participants(eventId, { status: q.status, limit: q.limit, cursor: q.cursor });
  }

  async attendanceCsv(principal: Principal | null, eventId: string, q: z.infer<typeof s.AttendanceCsvQuery>) {
    const a = await this.access.actor(principal);
    await this.access.assertEvent(a, eventId, ['organizer', 'faculty', 'admin']);
    const rows = await this.repo.attendanceRows(eventId, q.status, MAX_CSV_ROWS);
    if (!rows) throw new AppError('UNPROCESSABLE', `This report has more than ${MAX_CSV_ROWS} rows. Filter by status to export it in parts.`);
    return toCsv(
      ['registration_id', 'name', 'enrollment_no', 'ticket_type', 'registration_status', 'ticket_status', 'attendance_status', 'first_entry_at', 'entry_method'],
      rows.map((r) => [r.registrationId, r.displayName, r.enrollmentNo, r.ticketType, r.registrationStatus, r.ticketStatus, r.attendanceStatus, r.firstEntryAt, r.entryMethod]));
  }

  // ---- conflicts -------------------------------------------------------------------------------------------

  async conflicts(principal: Principal | null, q: z.infer<typeof s.ConflictQuery>) {
    const a = await this.access.actor(principal);
    const scope = await this.access.eventScope(a, q.eventId, ['organizer', 'admin']);
    return this.repo.conflicts(scope, {
      gateId: q.gateId, status: q.status, kind: q.kind, from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined,
      limit: q.limit, cursor: q.cursor,
    });
  }

  // ---- organizers ------------------------------------------------------------------------------------------

  async followerStats(principal: Principal | null, organizerId: string, q: RangeQuery): Promise<z.infer<typeof s.FollowerStats>> {
    const a = await this.access.actor(principal);
    await this.access.assertOrganizer(a, organizerId);
    const r = toRange(q);
    const [f, eventIds] = await Promise.all([this.repo.followerStats(organizerId, r), this.repo.organizerEventIds(organizerId)]);
    const base = r.from ? (f.beforeFrom ?? 0) : 0;
    let running = base;
    const points = f.series.map((x) => ({ bucket: x.bucket, newFollowers: x.value, cumulative: (running += x.value) }));
    // Registration totals cover all of the organizer's events; the performance table follows the requested date range.
    const all = await this.repo.overview(eventIds);
    const { totals } = all;
    const perf = r.from || r.to ? (await this.repo.overview(eventIds, r)).performance : all.performance;
    return {
      organizerId, totalFollowers: f.total,
      growth: { followersAtStart: r.from ? base : null, newFollowers: running - base, followersAtEnd: running },
      series: points,
      profileEngagement: f.engagement,
      registrations: { total: totals.registrations.confirmed + totals.registrations.waitlisted + totals.registrations.cancelled, confirmed: totals.registrations.confirmed },
      eventPerformance: perf,
      notes: [
        'Follower history is rebuilt from the follow date of current followers. Unfollows are not recorded, so earlier counts can be understated.',
        'Profile engagement lists only events recorded in analytics_events with an organizerId; nothing is estimated.',
        'Registrations are attributed through the event\'s organizer, which is exact.',
      ],
    };
  }

  // ---- assistant -------------------------------------------------------------------------------------------

  async assistantStats(principal: Principal | null, q: RangeQuery & { eventId?: string }) {
    const a = await this.access.actor(principal);
    const scope = await this.access.eventScope(a, q.eventId, ['organizer', 'admin']);
    return this.repo.assistantStats(scope, toRange(q));
  }

  async unanswered(principal: Principal | null, q: z.infer<typeof s.UnansweredQuery>) {
    const a = await this.access.actor(principal);
    const scope = await this.access.eventScope(a, q.eventId, ['organizer', 'admin']);
    return this.repo.unansweredList(scope, { status: q.status, limit: q.limit, cursor: q.cursor });
  }
}

