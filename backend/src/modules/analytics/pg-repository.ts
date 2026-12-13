import type { Db } from '../../database/types';
import { AppError } from '../../shared';
import type { AnalyticsRepository, RangeArgs } from './repository';
import type { z } from 'zod';
import type * as s from './schemas';

/**
 * Read-only analytics over the authoritative tables. Every statistic is a database aggregation (COUNT/FILTER/GROUP BY);
 * rows are only materialised for paged detail reports. Counts are cast to int/float8 because `pg` returns bigint/numeric as strings.
 *
 * Definitions (see docs/modules/MODULES.md, Module 09):
 *  - attended   : a confirmed registration with at least one attendance_records row of direction 'entry' (scans and approved manual corrections).
 *  - no_show    : confirmed registration, valid (not revoked) ticket, event status 'completed', and no entry record. Never before completion.
 *  - upcoming/in_progress/awaiting_completion : the registration's outcome is not final yet, so it is never counted as a no-show.
 */
export type Scope = readonly string[] | null; // null = every event (administrators only)
export type Range = RangeArgs;
type Gran = RangeArgs['granularity'];

class Params {
  readonly values: unknown[] = [];
  add(v: unknown, cast = ''): string { this.values.push(v); return `$${this.values.length}${cast}`; }
}

const bucket = (col: string, g: Gran, tz: string) => {
  if (g !== 'hour' && g !== 'day') throw new AppError('VALIDATION_FAILED', 'Invalid granularity.');
  return `(date_trunc('${g}', ${col} AT TIME ZONE ${tz}) AT TIME ZONE ${tz})`;
};
const rangeSql = (p: Params, col: string, r: { from?: Date; to?: Date }) =>
  `${r.from ? ` AND ${col} >= ${p.add(r.from, '::timestamptz')}` : ''}${r.to ? ` AND ${col} < ${p.add(r.to, '::timestamptz')}` : ''}`;
const scopeSql = (p: Params, col: string, scope: Scope) => `(${p.add(scope === null ? null : [...scope], '::uuid[]')} IS NULL OR ${col} = ANY(${p.add(scope === null ? null : [...scope], '::uuid[]')}))`;

/** One row per registration with its derived attendance outcome. Used for every participation statistic so they all agree. */
const participation = (now: string) => `
  SELECT r.id AS registration_id, r.event_id, r.user_id, r.ticket_type_id, r.status AS reg_status,
         r.created_at AS registered_at, r.created_at::text AS registered_key,
         t.status AS ticket_status, t.expires_at AS ticket_expires_at,
         fe.occurred_at AS first_entry_at, fe.method AS entry_method,
         e.status AS event_status, e.starts_at, e.ends_at, e.title, e.organizer_id,
         CASE
           WHEN e.status = 'cancelled' THEN 'cancelled'
           WHEN e.status = 'completed' OR (e.ends_at IS NOT NULL AND e.ends_at <= ${now}) THEN 'past'
           WHEN e.starts_at IS NOT NULL AND e.starts_at <= ${now} THEN 'ongoing'
           ELSE 'upcoming'
         END AS timeline,
         CASE
           WHEN r.status <> 'confirmed' OR e.status = 'cancelled' THEN 'not_applicable'
           WHEN fe.occurred_at IS NOT NULL THEN 'attended'
           WHEN t.status IS DISTINCT FROM 'valid' THEN 'not_applicable'
           WHEN e.status = 'completed' THEN 'no_show'
           WHEN e.ends_at IS NOT NULL AND e.ends_at <= ${now} THEN 'awaiting_completion'
           WHEN e.starts_at IS NOT NULL AND e.starts_at <= ${now} THEN 'in_progress'
           ELSE 'upcoming'
         END AS attendance_status
    FROM registrations r
    JOIN events e ON e.id = r.event_id
    LEFT JOIN tickets t ON t.registration_id = r.id
    LEFT JOIN LATERAL (SELECT a.occurred_at, a.method FROM attendance_records a
                        WHERE a.registration_id = r.id AND a.direction = 'entry' ORDER BY a.occurred_at LIMIT 1) fe ON true`;

export type AttendanceStatus = (typeof import('./schemas').ATTENDANCE_STATUSES)[number];
export interface ParticipationRow {
  registration_id: string; event_id: string; title: string; event_status: string; starts_at: Date | null; ends_at: Date | null;
  reg_status: string; ticket_status: string | null; ticket_expires_at: Date | null; registered_at: Date; registered_key: string;
  first_entry_at: Date | null; entry_method: string | null; timeline: string; attendance_status: AttendanceStatus;
}
export interface Page<T> { items: T[]; nextCursor: string | null }

export const encodeCursor = (parts: readonly string[]) => Buffer.from(JSON.stringify(parts)).toString('base64url');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PG_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;
/** Keyset cursor: [timestamp text, uuid]. Anything else is a client error, never passed to the database. */
export const decodeCursor = (c: string | undefined): [string, string] | null => {
  if (c === undefined || c === '') return null;
  let v: unknown = null;
  try { v = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')); } catch { /* rejected below */ }
  if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'string' || typeof v[1] !== 'string' || !PG_TIMESTAMP.test(v[0]) || !UUID.test(v[1])) {
    throw new AppError('VALIDATION_FAILED', 'Invalid cursor.');
  }
  return [v[0], v[1]];
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 10000) / 100 : null);

export class PgAnalyticsRepository implements AnalyticsRepository {
  constructor(private readonly db: Db, private readonly now: () => Date = () => new Date()) {}

  // ---- existing module interface ----------------------------------------------------------------------------

  async recordEngagement(i: { eventId: string; userId?: string; kind: string; props?: Record<string, unknown> }): Promise<void> {
    await this.db.query('INSERT INTO analytics_events (event_id, user_id, kind, props) VALUES ($1, $2, $3, $4)', [i.eventId, i.userId ?? null, i.kind, JSON.stringify(i.props ?? {})]);
  }

  async series(eventId: string, metric: (typeof s.ANALYTICS_METRICS)[number], range: { from?: Date; to?: Date; granularity: Gran; timezone?: string }): Promise<z.infer<typeof s.MetricSeries>> {
    const r: Range = { ...range, timezone: range.timezone ?? 'UTC' };
    const scope: Scope = [eventId];
    const points = await ({
      registrations: () => this.registrationsByStatus(scope, r),
      tickets: () => this.ticketsByStatus(scope, r),
      attendance: () => this.attendanceTrend(scope, r),
      'no-shows': () => this.noShowPoints(eventId),
      gates: () => this.gateTrend(eventId, r).then((rows) => rows.map((x) => ({ bucket: x.bucket, value: x.entries, dimension: x.gateId }))),
      'scan-conflicts': () => this.conflictsByKind(eventId, r),
      engagement: () => this.engagementByKind(eventId, r),
      assistant: () => this.assistantByAnswer(eventId, r),
    }[metric])();
    return { metric, points };
  }

  // ---- participation (registrations, tickets, attendance, no-shows) ---------------------------------------------

  private eventFilter(p: Params, scope: Scope, r: { from?: Date; to?: Date }) {
    return `${scopeSql(p, 'e.id', scope)}${rangeSql(p, 'COALESCE(e.starts_at, e.created_at)', r)}`;
  }

  async lifecycle(scope: Scope, r: { from?: Date; to?: Date } = {}) {
    const p = new Params();
    const now = p.add(this.now(), '::timestamptz');
    const where = this.eventFilter(p, scope, r);
    const { rows } = await this.db.query<Record<string, number>>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE e.status = 'draft')::int AS draft,
              count(*) FILTER (WHERE e.status = 'pending_approval')::int AS pending_approval,
              count(*) FILTER (WHERE e.status = 'approved')::int AS approved,
              count(*) FILTER (WHERE e.status = 'rejected')::int AS rejected,
              count(*) FILTER (WHERE e.status = 'published')::int AS published,
              count(*) FILTER (WHERE e.status = 'published' AND e.starts_at > ${now})::int AS upcoming,
              count(*) FILTER (WHERE e.status = 'published' AND e.starts_at <= ${now} AND (e.ends_at IS NULL OR e.ends_at > ${now}))::int AS ongoing,
              count(*) FILTER (WHERE e.status = 'published' AND e.ends_at <= ${now})::int AS awaiting_completion,
              count(*) FILTER (WHERE e.status = 'completed')::int AS completed,
              count(*) FILTER (WHERE e.status = 'cancelled')::int AS cancelled
         FROM events e WHERE ${where}`, p.values);
    return rows[0]!;
  }

  /**
   * Per-event participation counters in one aggregation. Totals and event-wise tables are both derived from it, so they always
   * agree and the participation pass runs once per request. Rows are aggregates (one per event), not registration records.
   */
  private async perEvent(scope: Scope, r: { from?: Date; to?: Date }) {
    const p = new Params();
    const now = p.add(this.now(), '::timestamptz');
    const filter = this.eventFilter(p, scope, r);
    const { rows } = await this.db.query<{
      id: string; title: string; status: string; starts_at: Date | null; ends_at: Date | null; confirmed: number; waitlisted: number; cancelled: number;
      tickets_issued: number; valid_tickets: number; revoked_tickets: number; active_tickets: number; attended: number; no_shows: number;
    }>(
      `WITH p AS (${participation(now)})
       SELECT e.id, e.title, e.status, e.starts_at, e.ends_at,
              count(*) FILTER (WHERE p.reg_status = 'confirmed')::int AS confirmed,
              count(*) FILTER (WHERE p.reg_status = 'waitlisted')::int AS waitlisted,
              count(*) FILTER (WHERE p.reg_status = 'cancelled')::int AS cancelled,
              count(p.ticket_status)::int AS tickets_issued,
              count(*) FILTER (WHERE p.ticket_status = 'valid' AND p.reg_status = 'confirmed')::int AS valid_tickets,
              count(*) FILTER (WHERE p.ticket_status = 'revoked')::int AS revoked_tickets,
              count(*) FILTER (WHERE p.ticket_status = 'valid' AND p.reg_status = 'confirmed' AND p.ticket_expires_at > ${now}
                                 AND e.status NOT IN ('cancelled', 'completed'))::int AS active_tickets,
              count(*) FILTER (WHERE p.attendance_status = 'attended')::int AS attended,
              count(*) FILTER (WHERE p.attendance_status = 'no_show')::int AS no_shows
         FROM events e LEFT JOIN p ON p.event_id = e.id
        WHERE ${filter}
        GROUP BY e.id ORDER BY e.starts_at DESC NULLS LAST, e.id`, p.values);
    return rows;
  }

  /** Totals (percentages use confirmed registrations as the denominator) plus the first `limit` events by start date. */
  async overview(scope: Scope, r: { from?: Date; to?: Date } = {}, limit = 50) {
    const rows = await this.perEvent(scope, r);
    const sum = (k: 'confirmed' | 'waitlisted' | 'cancelled' | 'tickets_issued' | 'valid_tickets' | 'revoked_tickets' | 'active_tickets' | 'attended' | 'no_shows') =>
      rows.reduce((n, x) => n + x[k], 0);
    const confirmed = sum('confirmed');
    const completedConfirmed = rows.filter((x) => x.status === 'completed').reduce((n, x) => n + x.confirmed, 0);
    return {
      totals: {
        registrations: { confirmed, waitlisted: sum('waitlisted'), cancelled: sum('cancelled') },
        tickets: { issued: sum('tickets_issued'), valid: sum('valid_tickets'), revoked: sum('revoked_tickets'), active: sum('active_tickets') },
        attendance: { attended: sum('attended'), attendancePct: pct(sum('attended'), confirmed) },
        noShows: { count: sum('no_shows'), pct: pct(sum('no_shows'), completedConfirmed), basis: 'confirmed registrations of completed events' },
      },
      performance: rows.slice(0, limit).map((e) => ({
        eventId: e.id, title: e.title, status: e.status, startsAt: iso(e.starts_at), endsAt: iso(e.ends_at),
        confirmed: e.confirmed, waitlisted: e.waitlisted, validTickets: e.valid_tickets, attended: e.attended, noShows: e.no_shows,
        attendancePct: pct(e.attended, e.confirmed), noShowPct: e.status === 'completed' ? pct(e.no_shows, e.confirmed) : null,
      })),
    };
  }

  async participationTotals(scope: Scope, r: { from?: Date; to?: Date } = {}) { return (await this.overview(scope, r, 0)).totals; }
  async eventPerformance(scope: Scope, r: { from?: Date; to?: Date } = {}, limit = 50) { return (await this.overview(scope, r, limit)).performance; }

  async registrationTrend(scope: Scope, r: Range) {
    const p = new Params();
    const tz = p.add(r.timezone, '::text');
    const { rows } = await this.db.query<{ bucket: Date; value: number }>(
      `SELECT ${bucket('r.created_at', r.granularity, tz)} AS bucket, count(*)::int AS value
         FROM registrations r WHERE r.status = 'confirmed' AND ${scopeSql(p, 'r.event_id', scope)}${rangeSql(p, 'r.created_at', r)}
        GROUP BY 1 ORDER BY 1`, p.values);
    return rows.map((x) => ({ bucket: x.bucket.toISOString(), value: x.value }));
  }

  /** Counted once per registration, at its first entry. Re-entries and offline duplicates do not inflate the trend. */
  async attendanceTrend(scope: Scope, r: Range) {
    const p = new Params();
    const tz = p.add(r.timezone, '::text');
    const { rows } = await this.db.query<{ bucket: Date; value: number }>(
      `SELECT ${bucket('fe.first_entry', r.granularity, tz)} AS bucket, count(*)::int AS value
         FROM (SELECT a.registration_id, min(a.occurred_at) AS first_entry
                 FROM attendance_records a JOIN registrations reg ON reg.id = a.registration_id AND reg.status = 'confirmed'
                WHERE a.direction = 'entry' AND ${scopeSql(p, 'a.event_id', scope)}
                GROUP BY a.registration_id) fe
        WHERE true${rangeSql(p, 'fe.first_entry', r)}
        GROUP BY 1 ORDER BY 1`, p.values);
    return rows.map((x) => ({ bucket: x.bucket.toISOString(), value: x.value }));
  }

  private async registrationsByStatus(scope: Scope, r: Range) {
    const p = new Params();
    const tz = p.add(r.timezone, '::text');
    const { rows } = await this.db.query<{ bucket: Date; value: number; dimension: string }>(
      `SELECT ${bucket('r.created_at', r.granularity, tz)} AS bucket, count(*)::int AS value, r.status AS dimension
         FROM registrations r WHERE ${scopeSql(p, 'r.event_id', scope)}${rangeSql(p, 'r.created_at', r)}
        GROUP BY 1, r.status ORDER BY 1, r.status`, p.values);
    return rows.map((x) => ({ bucket: x.bucket.toISOString(), value: x.value, dimension: x.dimension }));
  }

  private async ticketsByStatus(scope: Scope, r: Range) {
    const p = new Params();
    const tz = p.add(r.timezone, '::text');
    const { rows } = await this.db.query<{ bucket: Date; value: number; dimension: string }>(
      `SELECT ${bucket('t.issued_at', r.granularity, tz)} AS bucket, count(*)::int AS value, t.status AS dimension
         FROM tickets t WHERE ${scopeSql(p, 't.event_id', scope)}${rangeSql(p, 't.issued_at', r)}
        GROUP BY 1, t.status ORDER BY 1, t.status`, p.values);
    return rows.map((x) => ({ bucket: x.bucket.toISOString(), value: x.value, dimension: x.dimension }));
  }

  /** One point per ticket type, stamped at the event's end. Empty until the event is completed. */
  private async noShowPoints(eventId: string) {
    const p = new Params();
    const now = p.add(this.now(), '::timestamptz');
    const id = p.add(eventId, '::uuid');
    const { rows } = await this.db.query<{ at: Date; value: number; dimension: string }>(
      `WITH p AS (${participation(now)})
       SELECT COALESCE(e.ends_at, e.starts_at, e.created_at) AS at, count(*)::int AS value, tt.name AS dimension
         FROM p JOIN events e ON e.id = p.event_id JOIN ticket_types tt ON tt.id = p.ticket_type_id
        WHERE p.event_id = ${id} AND p.attendance_status = 'no_show'
        GROUP BY e.id, tt.name ORDER BY tt.name`, p.values);
    return rows.map((x) => ({ bucket: x.at.toISOString(), value: x.value, dimension: x.dimension }));
  }

  // ---- students --------------------------------------------------------------------------------------------

  async studentSummary(userId: string) {
    const p = new Params();
    const now = p.add(this.now(), '::timestamptz');
    const uid = p.add(userId, '::uuid');
    const { rows } = await this.db.query<Record<string, number>>(
      `WITH p AS (${participation(now)})
       SELECT count(*)::int AS total,
              count(*) FILTER (WHERE reg_status = 'confirmed')::int AS confirmed,
              count(*) FILTER (WHERE reg_status = 'waitlisted')::int AS waitlisted,
              count(*) FILTER (WHERE reg_status = 'cancelled')::int AS cancelled,
              count(*) FILTER (WHERE reg_status = 'confirmed' AND timeline IN ('upcoming', 'ongoing'))::int AS upcoming,
              count(*) FILTER (WHERE reg_status = 'confirmed' AND timeline = 'past')::int AS past,
              count(*) FILTER (WHERE attendance_status = 'attended')::int AS attended,
              count(*) FILTER (WHERE attendance_status = 'no_show')::int AS missed,
              count(*) FILTER (WHERE ticket_status = 'valid' AND reg_status = 'confirmed' AND ticket_expires_at > ${now})::int AS ticket_valid,
              count(*) FILTER (WHERE ticket_status = 'valid' AND reg_status = 'confirmed' AND ticket_expires_at <= ${now})::int AS ticket_expired,
              count(*) FILTER (WHERE ticket_status = 'revoked')::int AS ticket_revoked
         FROM p WHERE p.user_id = ${uid}`, p.values);
    const t = rows[0]!;
    return {
      registrations: { total: t.total!, confirmed: t.confirmed!, waitlisted: t.waitlisted!, cancelled: t.cancelled! },
      events: { upcoming: t.upcoming!, past: t.past!, attended: t.attended!, missed: t.missed! },
      tickets: { valid: t.ticket_valid!, expired: t.ticket_expired!, revoked: t.ticket_revoked! },
    };
  }

  /** A student's registrations, newest first. `timeline` limits to upcoming/ongoing or past events; `status` filters the outcome. */
  async studentRegistrations(userId: string, o: { status?: AttendanceStatus; timeline?: 'current' | 'past'; limit: number; cursor?: string }): Promise<Page<z.infer<typeof s.StudentHistoryItem>>> {
    const p = new Params();
    const now = p.add(this.now(), '::timestamptz');
    const uid = p.add(userId, '::uuid');
    const rows = await this.pageRows(p, now, `p.user_id = ${uid}${o.status ? ` AND p.attendance_status = ${p.add(o.status)}` : ''}${
      o.timeline === 'current' ? ` AND p.reg_status = 'confirmed' AND p.timeline IN ('upcoming', 'ongoing')` : o.timeline === 'past' ? ` AND p.reg_status = 'confirmed' AND p.timeline = 'past'` : ''}`, o);
    return this.toPage(rows, o.limit, (r) => ({
      registrationId: r.registration_id, eventId: r.event_id, eventTitle: r.title, eventStatus: r.event_status,
      startsAt: iso(r.starts_at), endsAt: iso(r.ends_at), registrationStatus: r.reg_status, ticketStatus: this.ticketStatus(r),
      attendanceStatus: r.attendance_status, firstEntryAt: iso(r.first_entry_at), registeredAt: r.registered_at.toISOString(),
    }));
  }

  private ticketStatus(r: ParticipationRow): 'valid' | 'revoked' | 'expired' | 'inactive' | 'none' {
    if (!r.ticket_status) return 'none';
    if (r.ticket_status === 'revoked') return 'revoked';
    if (r.reg_status !== 'confirmed') return 'inactive'; // not revoked, but its registration is cancelled or waitlisted
    return r.ticket_expires_at && r.ticket_expires_at <= this.now() ? 'expired' : 'valid';
  }

  private async pageRows(p: Params, now: string, where: string, o: { limit: number; cursor?: string }): Promise<ParticipationRow[]> {
    const c = decodeCursor(o.cursor);
    const keyset = c && c.length === 2 ? ` AND (p.registered_at, p.registration_id) < (${p.add(c[0], '::timestamptz')}, ${p.add(c[1], '::uuid')})` : '';
    const { rows } = await this.db.query<ParticipationRow>(
      `WITH p AS (${participation(now)}) SELECT * FROM p WHERE ${where}${keyset}
        ORDER BY p.registered_at DESC, p.registration_id DESC LIMIT ${p.add(o.limit + 1)}`, p.values);
    return rows;
  }

  private toPage<T>(rows: ParticipationRow[], limit: number, map: (r: ParticipationRow) => T): Page<T> {
    const more = rows.length > limit;
    const slice = more ? rows.slice(0, limit) : rows;
    const last = slice[slice.length - 1];
    return { items: slice.map(map), nextCursor: more && last ? encodeCursor([last.registered_key, last.registration_id]) : null };
  }

  // ---- per-event participants (organizers, faculty, admins) ------------------------------------------------------

  /** Identifies a participant by name and enrolment number only. Email addresses are never selected. */
  async participants(eventId: string, o: { status?: AttendanceStatus; limit: number; cursor?: string }): Promise<Page<z.infer<typeof s.ParticipantItem>>> {
    const p = new Params();
    const now = p.add(this.now(), '::timestamptz');
    const id = p.add(eventId, '::uuid');
    const c = decodeCursor(o.cursor);
    const keyset = c && c.length === 2 ? ` AND (p.registered_at, p.registration_id) < (${p.add(c[0], '::timestamptz')}, ${p.add(c[1], '::uuid')})` : '';
    const { rows } = await this.db.query<ParticipationRow & { display_name: string; enrollment_no: string | null; ticket_type: string }>(
      `WITH p AS (${participation(now)})
       SELECT p.*, u.display_name, sp.enrollment_no, tt.name AS ticket_type
         FROM p JOIN users u ON u.id = p.user_id LEFT JOIN student_profiles sp ON sp.user_id = u.id JOIN ticket_types tt ON tt.id = p.ticket_type_id
        WHERE p.event_id = ${id}${o.status ? ` AND p.attendance_status = ${p.add(o.status)}` : ''}${keyset}
        ORDER BY p.registered_at DESC, p.registration_id DESC LIMIT ${p.add(o.limit + 1)}`, p.values);
    const more = rows.length > o.limit;
    const slice = more ? rows.slice(0, o.limit) : rows;
    const last = slice[slice.length - 1];
    return {
      items: slice.map((r) => ({
        registrationId: r.registration_id, displayName: r.display_name, enrollmentNo: r.enrollment_no, ticketType: r.ticket_type,
        registrationStatus: r.reg_status, ticketStatus: this.ticketStatus(r), attendanceStatus: r.attendance_status,
        firstEntryAt: iso(r.first_entry_at), entryMethod: r.entry_method as z.infer<typeof s.ParticipantItem>['entryMethod'],
      })),
      nextCursor: more && last ? encodeCursor([last.registered_key, last.registration_id]) : null,
    };
  }

  // ---- gates ------------------------------------------------------------------------------------------------

  /** Time filters use the scan's own timestamp (device clock) for attempts and the attendance record's `occurred_at` for entries. */
  async gateReport(eventId: string, r: Range): Promise<z.infer<typeof s.GateReport>> {
    const p = new Params();
    const id = p.add(eventId, '::uuid');
    const scanRange = rangeSql(p, 's.scanned_at', r);
    const entryRange = rangeSql(p, 'a.occurred_at', r);
    const { rows } = await this.db.query<{
      gate_id: string; name: string; status: string; entries: number; unique_entrants: number; exits: number; attempts: number; successful: number;
      rejected: number; duplicates: number; offline: number; mismatches: number; max_lag: number | null; avg_lag: number | null;
    }>(
      `SELECT g.id AS gate_id, g.name, g.status,
              COALESCE(att.entries, 0)::int AS entries, COALESCE(att.unique_entrants, 0)::int AS unique_entrants, COALESCE(att.exits, 0)::int AS exits,
              COALESCE(sc.attempts, 0)::int AS attempts, COALESCE(sc.successful, 0)::int AS successful, COALESCE(sc.rejected, 0)::int AS rejected,
              COALESCE(sc.duplicates, 0)::int AS duplicates, COALESCE(sc.offline, 0)::int AS offline, COALESCE(sc.mismatches, 0)::int AS mismatches,
              sc.max_lag::float8 AS max_lag, sc.avg_lag::float8 AS avg_lag
         FROM gates g
         LEFT JOIN (SELECT s.gate_id, count(*) AS attempts,
                           count(*) FILTER (WHERE s.result = 'accepted') AS successful,
                           count(*) FILTER (WHERE s.result NOT IN ('accepted', 'duplicate')) AS rejected,
                           count(*) FILTER (WHERE s.result = 'duplicate') AS duplicates,
                           count(*) FILTER (WHERE s.method = 'qr_offline') AS offline,
                           count(*) FILTER (WHERE s.local_result IS NOT NULL AND s.local_result <> s.result) AS mismatches,
                           max(EXTRACT(EPOCH FROM (s.received_at - s.scanned_at))) FILTER (WHERE s.method = 'qr_offline') AS max_lag,
                           avg(EXTRACT(EPOCH FROM (s.received_at - s.scanned_at))) FILTER (WHERE s.method = 'qr_offline') AS avg_lag
                      FROM scan_events s WHERE s.event_id = ${id}${scanRange} GROUP BY s.gate_id) sc ON sc.gate_id = g.id
         LEFT JOIN (SELECT a.gate_id, count(*) FILTER (WHERE a.direction = 'entry') AS entries,
                           count(DISTINCT a.registration_id) FILTER (WHERE a.direction = 'entry') AS unique_entrants,
                           count(*) FILTER (WHERE a.direction = 'exit') AS exits
                      FROM attendance_records a WHERE a.event_id = ${id}${entryRange} GROUP BY a.gate_id) att ON att.gate_id = g.id
        WHERE g.event_id = ${id} ORDER BY g.name`, p.values);

    const p2 = new Params();
    const id2 = p2.add(eventId, '::uuid');
    const outcomes = await this.db.query<{ result: z.infer<typeof s.GateReport>['scanOutcomes'][number]['result']; count: number }>(
      `SELECT s.result, count(*)::int AS count FROM scan_events s WHERE s.event_id = ${id2}${rangeSql(p2, 's.scanned_at', r)} GROUP BY s.result ORDER BY s.result`, p2.values);
    const p3 = new Params();
    const id3 = p3.add(eventId, '::uuid');
    const off = await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM scan_conflicts c WHERE c.event_id = ${id3} AND c.kind = 'offline_double_entry'${rangeSql(p3, 'c.detected_at', r)}`, p3.values);

    return {
      eventId,
      gates: rows.map((g) => ({
        gateId: g.gate_id, name: g.name, status: g.status, entries: g.entries, uniqueEntrants: g.unique_entrants, exits: g.exits,
        scanAttempts: g.attempts, successfulScans: g.successful, rejectedScans: g.rejected, duplicateScans: g.duplicates,
        offline: { scans: g.offline, localDecisionMismatches: g.mismatches, maxSyncLagSeconds: g.max_lag, avgSyncLagSeconds: g.avg_lag },
      })),
      trend: (await this.gateTrend(eventId, r)).map((t) => ({ bucket: t.bucket, gateId: t.gateId, entries: t.entries })),
      scanOutcomes: outcomes.rows,
      offlineConflicts: off.rows[0]!.n,
      notes: [
        '`entries` counts accepted entry records; a visitor who leaves and re-enters is counted again. `uniqueEntrants` counts distinct registrations.',
        '`scanAttempts` includes rejected and duplicate scans; only attendance records count as attendance.',
        'Scan times come from device clocks. Offline scans are synchronised later; see `offline.maxSyncLagSeconds`.',
      ],
    };
  }

  async gateTrend(eventId: string, r: Range) {
    const p = new Params();
    const tz = p.add(r.timezone, '::text');
    const id = p.add(eventId, '::uuid');
    const { rows } = await this.db.query<{ bucket: Date; gate_id: string; entries: number }>(
      `SELECT ${bucket('a.occurred_at', r.granularity, tz)} AS bucket, a.gate_id, count(*)::int AS entries
         FROM attendance_records a WHERE a.event_id = ${id} AND a.direction = 'entry'${rangeSql(p, 'a.occurred_at', r)}
        GROUP BY 1, a.gate_id ORDER BY 1, a.gate_id`, p.values);
    return rows.map((x) => ({ bucket: x.bucket.toISOString(), gateId: x.gate_id, entries: x.entries }));
  }

  // ---- scan conflicts ---------------------------------------------------------------------------------------

  private async conflictsByKind(eventId: string, r: Range) {
    const p = new Params();
    const tz = p.add(r.timezone, '::text');
    const id = p.add(eventId, '::uuid');
    const { rows } = await this.db.query<{ bucket: Date; value: number; dimension: string }>(
      `SELECT ${bucket('c.detected_at', r.granularity, tz)} AS bucket, count(*)::int AS value, c.kind AS dimension
         FROM scan_conflicts c WHERE c.event_id = ${id}${rangeSql(p, 'c.detected_at', r)} GROUP BY 1, c.kind ORDER BY 1, c.kind`, p.values);
    return rows.map((x) => ({ bucket: x.bucket.toISOString(), value: x.value, dimension: x.dimension }));
  }

  /** Conflicts are reported as recorded. Nothing here resolves them: no reconciliation policy is defined yet. */
  async conflicts(scope: Scope, o: { gateId?: string; status?: string; kind?: string; from?: Date; to?: Date; limit: number; cursor?: string }): Promise<Page<z.infer<typeof s.ConflictItem>>> {
    const p = new Params();
    const c = decodeCursor(o.cursor);
    const where = [
      scopeSql(p, 'c.event_id', scope),
      o.status ? `c.status = ${p.add(o.status)}` : 'true',
      o.kind ? `c.kind = ${p.add(o.kind)}` : 'true',
      o.gateId ? `EXISTS (SELECT 1 FROM scan_events s WHERE s.event_id = c.event_id AND s.scan_id = ANY(c.scan_ids) AND s.gate_id = ${p.add(o.gateId, '::uuid')})` : 'true',
      c && c.length === 2 ? `(c.detected_at, c.id) < (${p.add(c[0], '::timestamptz')}, ${p.add(c[1], '::uuid')})` : 'true',
    ].join(' AND ') + rangeSql(p, 'c.detected_at', o);
    const { rows } = await this.db.query<{
      id: string; event_id: string; title: string; ticket_id: string | null; kind: string; status: string; scan_ids: string[];
      detected_at: Date; detected_key: string; resolved_by: string | null; resolved_at: Date | null; resolution_note: string | null;
    }>(
      `SELECT c.id, c.event_id, e.title, c.ticket_id, c.kind, c.status, c.scan_ids, c.detected_at, c.detected_at::text AS detected_key,
              c.resolved_by, c.resolved_at, c.resolution_note
         FROM scan_conflicts c JOIN events e ON e.id = c.event_id WHERE ${where}
        ORDER BY c.detected_at DESC, c.id DESC LIMIT ${p.add(o.limit + 1)}`, p.values);
    const more = rows.length > o.limit;
    const slice = more ? rows.slice(0, o.limit) : rows;

    const scanIds = [...new Set(slice.flatMap((x) => x.scan_ids))];
    const scans = scanIds.length === 0 ? [] : (await this.db.query<{
      scan_id: string; event_id: string; gate_id: string; gate_name: string; device_id: string | null; device_name: string | null;
      direction: string; method: string; result: string; local_result: string | null; scanned_at: Date;
    }>(
      `SELECT s.scan_id, s.event_id, s.gate_id, g.name AS gate_name, s.device_id, d.name AS device_name, s.direction, s.method, s.result, s.local_result, s.scanned_at
         FROM scan_events s JOIN gates g ON g.id = s.gate_id LEFT JOIN scanner_devices d ON d.id = s.device_id
        WHERE s.event_id = ANY($1::uuid[]) AND s.scan_id = ANY($2::uuid[]) ORDER BY s.scanned_at`,
      [[...new Set(slice.map((x) => x.event_id))], scanIds])).rows;

    const items = slice.map((x) => ({
      id: x.id, eventId: x.event_id, eventTitle: x.title, kind: x.kind, status: x.status, ticketId: x.ticket_id, detectedAt: x.detected_at.toISOString(),
      scans: scans.filter((sc) => sc.event_id === x.event_id && x.scan_ids.includes(sc.scan_id)).map((sc) => ({
        scanId: sc.scan_id, gateId: sc.gate_id, gateName: sc.gate_name, deviceId: sc.device_id, deviceName: sc.device_name,
        direction: sc.direction, method: sc.method, result: sc.result, localResult: sc.local_result, scannedAt: sc.scanned_at.toISOString(),
      })),
      resolution: { resolvedBy: x.resolved_by, resolvedAt: iso(x.resolved_at), note: x.resolution_note },
      // The schema keeps one resolution per conflict, so the history is detection plus that single outcome.
      history: [
        { action: 'detected', at: x.detected_at.toISOString(), by: null, note: null },
        ...(x.resolved_at ? [{ action: x.status, at: x.resolved_at.toISOString(), by: x.resolved_by, note: x.resolution_note }] : []),
      ],
    })) as z.infer<typeof s.ConflictItem>[];
    const last = slice[slice.length - 1];
    return { items, nextCursor: more && last ? encodeCursor([last.detected_key, last.id]) : null };
  }

  // ---- organizers -------------------------------------------------------------------------------------------

  async followerStats(organizerId: string, r: Range) {
    const p = new Params();
    const tz = p.add(r.timezone, '::text');
    const id = p.add(organizerId, '::uuid');
    const series = await this.db.query<{ bucket: Date; value: number }>(
      `SELECT ${bucket('f.followed_at', r.granularity, tz)} AS bucket, count(*)::int AS value
         FROM organizer_followers f WHERE f.organizer_id = ${id}${rangeSql(p, 'f.followed_at', r)} GROUP BY 1 ORDER BY 1`, p.values);
    const p2 = new Params();
    const id2 = p2.add(organizerId, '::uuid');
    const before = r.from ? p2.add(r.from, '::timestamptz') : null;
    const tot = await this.db.query<{ total: number; before_from: number | null }>(
      `SELECT count(*)::int AS total${before ? `, count(*) FILTER (WHERE followed_at < ${before})::int AS before_from` : ', NULL::int AS before_from'}
         FROM organizer_followers WHERE organizer_id = ${id2}`, p2.values);
    const p3 = new Params();
    const id3 = p3.add(organizerId, '::text');
    const eng = await this.db.query<{ kind: string; count: number }>(
      `SELECT kind, count(*)::int AS count FROM analytics_events WHERE props->>'organizerId' = ${id3}${rangeSql(p3, 'occurred_at', r)} GROUP BY kind ORDER BY kind`, p3.values);
    return { total: tot.rows[0]!.total, beforeFrom: tot.rows[0]!.before_from, series: series.rows.map((x) => ({ bucket: x.bucket.toISOString(), value: x.value })), engagement: eng.rows };
  }

  async organizerEventIds(organizerId: string): Promise<string[]> {
    const { rows } = await this.db.query<{ id: string }>('SELECT id FROM events WHERE organizer_id = $1', [organizerId]);
    return rows.map((x) => x.id);
  }

  // ---- event assistant --------------------------------------------------------------------------------------

  private async engagementByKind(eventId: string, r: Range) {
    const p = new Params();
    const tz = p.add(r.timezone, '::text');
    const id = p.add(eventId, '::uuid');
    const { rows } = await this.db.query<{ bucket: Date; value: number; dimension: string }>(
      `SELECT ${bucket('a.occurred_at', r.granularity, tz)} AS bucket, count(*)::int AS value, a.kind AS dimension
         FROM analytics_events a WHERE a.event_id = ${id}${rangeSql(p, 'a.occurred_at', r)} GROUP BY 1, a.kind ORDER BY 1, a.kind`, p.values);
    return rows.map((x) => ({ bucket: x.bucket.toISOString(), value: x.value, dimension: x.dimension }));
  }

  /** The assistant's own flag decides: a reply that says the information is unavailable (answered = false) is never counted as answered. */
  private async assistantByAnswer(eventId: string, r: Range) {
    const p = new Params();
    const tz = p.add(r.timezone, '::text');
    const id = p.add(eventId, '::uuid');
    const { rows } = await this.db.query<{ bucket: Date; value: number; dimension: string }>(
      `SELECT ${bucket('m.created_at', r.granularity, tz)} AS bucket, count(*)::int AS value,
              CASE WHEN m.answered IS TRUE THEN 'answered' WHEN m.answered IS FALSE THEN 'unanswered' ELSE 'unknown' END AS dimension
         FROM assistant_messages m WHERE m.event_id = ${id} AND m.role = 'assistant'${rangeSql(p, 'm.created_at', r)}
        GROUP BY 1, 3 ORDER BY 1, 3`, p.values);
    return rows.map((x) => ({ bucket: x.bucket.toISOString(), value: x.value, dimension: x.dimension }));
  }

  async assistantStats(scope: Scope, r: Range) {
    const p = new Params();
    const sc = scopeSql(p, 'm.event_id', scope);
    const rng = rangeSql(p, 'm.created_at', r);
    const totals = await this.db.query<Record<string, number>>(
      `SELECT count(DISTINCT m.conversation_id)::int AS conversations,
              count(*) FILTER (WHERE m.role = 'user')::int AS questions,
              count(*) FILTER (WHERE m.role = 'assistant')::int AS replies,
              count(*) FILTER (WHERE m.role = 'assistant' AND m.answered IS TRUE)::int AS answered,
              count(*) FILTER (WHERE m.role = 'assistant' AND m.answered IS FALSE)::int AS unanswered,
              count(*) FILTER (WHERE m.role = 'assistant' AND m.answered IS NULL)::int AS unknown,
              count(*) FILTER (WHERE m.role = 'assistant' AND m.answered IS TRUE AND jsonb_array_length(m.citations) > 0)::int AS grounded,
              count(*) FILTER (WHERE m.role = 'assistant' AND m.helpful IS TRUE)::int AS helpful,
              count(*) FILTER (WHERE m.role = 'assistant' AND m.helpful IS FALSE)::int AS not_helpful
         FROM assistant_messages m WHERE ${sc}${rng}`, p.values);
    const t = totals.rows[0]!;

    const pe = new Params();
    const sce = scopeSql(pe, 'm.event_id', scope);
    const rnge = rangeSql(pe, 'm.created_at', r);
    const perEvent = await this.db.query<{ event_id: string; title: string; conversations: number; questions: number; unanswered: number }>(
      `SELECT m.event_id, e.title, count(DISTINCT m.conversation_id)::int AS conversations,
              count(*) FILTER (WHERE m.role = 'user')::int AS questions,
              count(*) FILTER (WHERE m.role = 'assistant' AND m.answered IS FALSE)::int AS unanswered
         FROM assistant_messages m JOIN events e ON e.id = m.event_id WHERE ${sce}${rnge}
        GROUP BY m.event_id, e.title ORDER BY questions DESC, m.event_id LIMIT 50`, pe.values);

    const pt = new Params();
    const tzt = pt.add(r.timezone, '::text');
    const sct = scopeSql(pt, 'm.event_id', scope);
    const rngt = rangeSql(pt, 'm.created_at', r);
    const trend = await this.db.query<{ bucket: Date; value: number }>(
      `SELECT ${bucket('m.created_at', r.granularity, tzt)} AS bucket, count(*)::int AS value
         FROM assistant_messages m WHERE m.role = 'user' AND ${sct}${rngt} GROUP BY 1 ORDER BY 1`, pt.values);

    // Questions asked at least twice, grouped on normalised text. No student identity is selected.
    const pf = new Params();
    const scf = scopeSql(pf, 'm.event_id', scope);
    const rngf = rangeSql(pf, 'm.created_at', r);
    const faq = await this.db.query<{ question: string; count: number; events: number }>(
      `SELECT lower(btrim(regexp_replace(m.content, '\\s+', ' ', 'g'))) AS question, count(*)::int AS count, count(DISTINCT m.event_id)::int AS events
         FROM assistant_messages m WHERE m.role = 'user' AND ${scf}${rngf}
        GROUP BY 1 HAVING count(*) >= 2 ORDER BY count DESC, question LIMIT 20`, pf.values);

    const pu = new Params();
    const scu = scopeSql(pu, 'u.event_id', scope);
    const rngu = rangeSql(pu, 'u.asked_at', r);
    const unanswered = await this.db.query<{ status: string; count: number; forwarded: number }>(
      `SELECT u.status, count(*)::int AS count, count(*) FILTER (WHERE u.forwarded_at IS NOT NULL)::int AS forwarded
         FROM unanswered_questions u WHERE ${scu}${rngu} GROUP BY u.status ORDER BY u.status`, pu.values);

    return {
      conversations: t.conversations!, questions: t.questions!,
      replies: { total: t.replies!, answered: t.answered!, unanswered: t.unanswered!, unknown: t.unknown! },
      grounding: { groundedAnswers: t.grounded!, groundedPct: pct(t.grounded!, t.answered!) },
      feedback: { helpful: t.helpful!, notHelpful: t.not_helpful! },
      perEvent: perEvent.rows.map((x) => ({ eventId: x.event_id, title: x.title, conversations: x.conversations, questions: x.questions, unansweredReplies: x.unanswered })),
      trend: trend.rows.map((x) => ({ bucket: x.bucket.toISOString(), value: x.value })),
      frequentQuestions: faq.rows,
      unansweredQuestions: unanswered.rows.map((x) => ({ status: x.status, count: x.count, forwardedToOrganizer: x.forwarded })),
    };
  }

  async unansweredList(scope: Scope, o: { status?: string; limit: number; cursor?: string }): Promise<Page<z.infer<typeof s.UnansweredItem>>> {
    const p = new Params();
    const c = decodeCursor(o.cursor);
    const where = [
      scopeSql(p, 'u.event_id', scope),
      o.status ? `u.status = ${p.add(o.status)}` : 'true',
      c && c.length === 2 ? `(u.asked_at, u.id) < (${p.add(c[0], '::timestamptz')}, ${p.add(c[1], '::uuid')})` : 'true',
    ].join(' AND ');
    const { rows } = await this.db.query<{ id: string; event_id: string; title: string; question: string; status: string; asked_at: Date; asked_key: string; forwarded_at: Date | null }>(
      `SELECT u.id, u.event_id, e.title, u.question, u.status, u.asked_at, u.asked_at::text AS asked_key, u.forwarded_at
         FROM unanswered_questions u JOIN events e ON e.id = u.event_id WHERE ${where}
        ORDER BY u.asked_at DESC, u.id DESC LIMIT ${p.add(o.limit + 1)}`, p.values);
    const more = rows.length > o.limit;
    const slice = more ? rows.slice(0, o.limit) : rows;
    const last = slice[slice.length - 1];
    return {
      items: slice.map((x) => ({
        id: x.id, eventId: x.event_id, eventTitle: x.title, question: x.question, status: x.status as 'open' | 'answered' | 'dismissed',
        askedAt: x.asked_at.toISOString(), forwardedAt: iso(x.forwarded_at),
      })),
      nextCursor: more && last ? encodeCursor([last.asked_key, last.id]) : null,
    };
  }

  // ---- platform (administrators) ---------------------------------------------------------------------------

  async platform(r: Range, activeWindowDays: number) {
    const now = this.now();
    const since = new Date(now.getTime() - activeWindowDays * 24 * 3600 * 1000);
    const q = async <T>(sql: string, params: unknown[] = []) => (await this.db.query<T>(sql, params)).rows;

    const trend = async (table: string, col: string, extra = '') => {
      const p = new Params();
      const tz = p.add(r.timezone, '::text');
      const rows = await this.db.query<{ bucket: Date; value: number }>(
        `SELECT ${bucket(col, r.granularity, tz)} AS bucket, count(*)::int AS value FROM ${table} WHERE true${extra}${rangeSql(p, col, r)} GROUP BY 1 ORDER BY 1`, p.values);
      return rows.rows.map((x) => ({ bucket: x.bucket.toISOString(), value: x.value }));
    };
    const ps = new Params();
    const scanRange = rangeSql(ps, 'scanned_at', r);

    // Independent aggregates: issued together so the dashboard costs one round of queries, not sixteen in a row.
    const [usersByRole, users, activeUsers, organizers, events, totals, scanOutcomes, conflicts, assistant,
      orgGrowth, regTrend, entryTrend, userTrend, questionTrend] = await Promise.all([
      q<{ role: string; active: number; suspended: number }>(
        `SELECT ur.role, count(*) FILTER (WHERE u.status = 'active')::int AS active, count(*) FILTER (WHERE u.status = 'suspended')::int AS suspended
           FROM user_roles ur JOIN users u ON u.id = ur.user_id GROUP BY ur.role ORDER BY ur.role`),
      q<{ total: number; active: number; suspended: number }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'active')::int AS active, count(*) FILTER (WHERE status = 'suspended')::int AS suspended FROM users`),
      // "Active" = an active account with a recorded action in the window: a session refresh, a registration, an assistant
      // conversation or a tracked engagement event.
      q<{ n: number }>(
        `SELECT count(DISTINCT x.uid)::int AS n FROM (
           SELECT user_id AS uid FROM user_sessions WHERE last_seen_at >= $1
           UNION ALL SELECT user_id FROM registrations WHERE created_at >= $1
           UNION ALL SELECT user_id FROM assistant_conversations WHERE created_at >= $1
           UNION ALL SELECT user_id FROM analytics_events WHERE user_id IS NOT NULL AND occurred_at >= $1) x
           JOIN users u ON u.id = x.uid AND u.status = 'active'`, [since]),
      q<{ total: number; verified: number }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE verification_status = 'verified')::int AS verified FROM organizers`),
      this.lifecycle(null),
      this.participationTotals(null),
      q<{ result: string; count: number }>(`SELECT result, count(*)::int AS count FROM scan_events WHERE true${scanRange} GROUP BY result ORDER BY result`, ps.values),
      q<{ kind: string; count: number }>(`SELECT kind, count(*)::int AS count FROM scan_conflicts WHERE status = 'open' GROUP BY kind ORDER BY kind`),
      this.assistantStats(null, r),
      trend('organizers', 'created_at'),
      trend('registrations', 'created_at', ` AND status = 'confirmed'`),
      trend('attendance_records', 'occurred_at', ` AND direction = 'entry'`),
      trend('users', 'created_at'),
      trend('assistant_messages', 'created_at', ` AND role = 'user'`),
    ]);

    return {
      users: { total: users[0]!.total, active: users[0]!.active, suspended: users[0]!.suspended, byRole: usersByRole },
      activeUsers: { count: activeUsers[0]!.n, windowDays: activeWindowDays, since: since.toISOString() },
      organizers: { total: organizers[0]!.total, verified: organizers[0]!.verified, growth: orgGrowth },
      events: { total: events.total!, byStatus: events },
      registrations: totals.registrations, tickets: totals.tickets, attendance: totals.attendance, noShows: totals.noShows,
      scanOutcomes, openScanConflicts: conflicts,
      assistant: { conversations: assistant.conversations, questions: assistant.questions, replies: assistant.replies, unansweredQuestions: assistant.unansweredQuestions },
      trends: { registrations: regTrend, entries: entryTrend, newUsers: userTrend, assistantQuestions: questionTrend },
    };
  }

  // ---- CSV --------------------------------------------------------------------------------------------------

  async attendanceRows(eventId: string, status: AttendanceStatus | undefined, max: number) {
    const page = await this.participants(eventId, { status, limit: max });
    return page.nextCursor ? null : page.items; // null: more than `max` rows
  }
}
