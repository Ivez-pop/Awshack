import type { z } from 'zod';
import { AppError } from '../../shared';
import type { Handler, HandlerMap } from '../../shared';
import type { Principal } from '../../shared/types';
import type { EventItem, GateFlowStore, ScanRecord, TicketItem } from '../../shared/aws/store';
import type { RegItem, RegistrationStore } from '../../shared/aws/registrations';
import type { ProfileStore } from '../../shared/aws/profiles';
import type { OrganizerStore } from '../../shared/aws/organizer-store';
import type { AiStore } from '../../shared/aws/ai-store';
import { randomUUID } from 'node:crypto';
import { toCsv } from './csv';
import type * as s from './schemas';

/**
 * Dashboards and reports computed from the DynamoDB gate-flow table, for deployments without PostgreSQL (the Lambda).
 * Same operations and response schemas as the PostgreSQL implementation (handlers.ts); compose.ts picks one.
 * shortcut: every report reads the event's items on demand (no rollups). Fine for campus events of a few thousand tickets; add rollups beyond that.
 */
export const DDB_ANALYTICS_OPERATION_IDS = [
  'analytics.studentDashboard', 'analytics.studentHistory', 'analytics.organizerDashboard', 'analytics.facultyDashboard', 'analytics.adminDashboard',
  'analytics.eventMetric', 'analytics.gateReport', 'analytics.participantReport', 'analytics.attendanceCsv', 'analytics.scanConflicts',
  'analytics.volunteerDashboard', 'analytics.organizerFollowers', 'analytics.assistantStats', 'analytics.unansweredQuestions',
  'analytics.createExport', 'analytics.getExport',
] as const;

export interface DdbAnalyticsDeps {
  store: GateFlowStore;
  registrations: Pick<RegistrationStore, 'listForEvent' | 'listMine' | 'getTicket'>;
  /** Open reports for the admin dashboard. */
  openReports?: () => Promise<number>;
  /** Enrolment numbers for self-registered participants. */
  profiles?: Pick<ProfileStore, 'get'>;
  organizers?: Pick<OrganizerStore, 'getOrganizer' | 'listFollowers' | 'followerEvents' | 'listIndexedEvents'>;
  ai?: Pick<AiStore, 'listUnanswered' | 'listFaqs' | 'listKnowledge'>;
  /** Report files: write the CSV, store the export record, and sign a download link. Absent = exports answer 422. */
  exports?: {
    put(key: string, csv: string): Promise<void>;
    save(x: ExportItem): Promise<void>;
    get(id: string): Promise<ExportItem | null>;
    downloadUrl(key: string): string;
  };
  now?: () => Date;
}

export interface ExportItem { id: string; requestedBy: string; type: string; eventId: string | null; status: 'ready' | 'failed'; key: string | null; createdAt: string; error?: string }
type Attendance = (typeof s.ATTENDANCE_STATUSES)[number];
type Metric = (typeof s.ANALYTICS_METRICS)[number];
type Range = { from?: string; to?: string; timezone: string; granularity: 'hour' | 'day' };
/** Faculty see attendance outcomes only (same rule as the PostgreSQL implementation). */
const FACULTY_METRICS: ReadonlySet<Metric> = new Set(['registrations', 'attendance', 'no-shows', 'gates']);

const user = (p: Principal | null) => { if (p?.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.'); return p; };
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
const page = <T>(all: T[], q: { limit: number; cursor?: string }) => {
  const start = Number(q.cursor ?? 0) || 0, end = start + q.limit;
  return { items: all.slice(start, end), nextCursor: end < all.length ? String(end) : null };
};

/** Start of the hour/day containing `iso`, cut in `tz`, as a UTC ISO string. */
export function bucketOf(iso: string, tz: string, g: 'hour' | 'day'): string {
  const d = new Date(iso);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(d).map((p) => [p.type, Number(p.value)]));
  const offset = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!) - Math.floor(d.getTime() / 1000) * 1000;
  return new Date(Date.UTC(parts.year!, parts.month! - 1, parts.day!, g === 'hour' ? parts.hour! : 0) - offset).toISOString();
}
const inRange = (iso: string | undefined | null, r: { from?: string; to?: string }) => !!iso && (!r.from || iso >= new Date(r.from).toISOString()) && (!r.to || iso < new Date(r.to).toISOString());
const count = (isos: (string | undefined | null)[], r: Range, dimension?: string) => {
  const m = new Map<string, number>();
  for (const t of isos) if (inRange(t, r)) { const b = bucketOf(t!, r.timezone, r.granularity); m.set(b, (m.get(b) ?? 0) + 1); }
  return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([bucket, value]) => ({ bucket, value, ...(dimension ? { dimension } : {}) }));
};

export function createDdbAnalyticsHandlers(d: DdbAnalyticsDeps): HandlerMap {
  const { store } = d;
  const nowIso = () => (d.now ?? (() => new Date()))().toISOString();

  const isOwner = (e: EventItem, p: Extract<Principal, { kind: 'user' }>) => p.roles.includes('admin') || (p.roles.includes('organizer') && e.ownerSub === p.userId);
  const isFaculty = (e: EventItem, p: Extract<Principal, { kind: 'user' }>) => p.roles.includes('faculty') && !!e.facultyIds?.includes(p.userId);
  /** Same rule as the PostgreSQL AnalyticsAccess: anything the caller may not see is NOT_FOUND, so event ids cannot be probed. */
  async function readable(p: Principal | null, eventId: string, allowFaculty = true) {
    const u = user(p);
    const e = await store.getEvent(eventId);
    if (!e || !(isOwner(e, u) || (allowFaculty && isFaculty(e, u)))) throw new AppError('NOT_FOUND', 'Event not found.');
    return { u, e, facultyOnly: !isOwner(e, u) };
  }

  const attendanceOf = (e: EventItem, t: TicketItem | null, reg: RegItem | null): Attendance => {
    if (reg && reg.status !== 'confirmed') return 'not_applicable';
    if (t?.enteredAt) return 'attended';
    if (e.status === 'cancelled') return 'not_applicable';
    const now = nowIso();
    if (e.status === 'completed' || (e.endsAt && e.endsAt <= now)) return 'no_show';
    if (e.startsAt && e.startsAt > now) return 'upcoming';
    return e.startsAt ? 'in_progress' : 'awaiting_completion';
  };
  const ticketStatusOf = (t: TicketItem | null, reg: RegItem | null) =>
    !t ? (reg?.status === 'waitlisted' ? 'inactive' as const : 'none' as const) : t.revoked ? 'revoked' as const : t.expiresAt <= nowIso() ? 'expired' as const : 'valid' as const;

  /** One row per ticket (CSV imports and self-registrations), plus waitlisted and cancelled registrations without a live ticket. */
  async function participants(e: EventItem) {
    const [tickets, regs, scans] = await Promise.all([store.listTickets(e.eventId), d.registrations.listForEvent(e.eventId), store.listScans(e.eventId)]);
    const byTicket = new Map(regs.filter((r) => r.ticketId).map((r) => [r.ticketId!, r]));
    const method = new Map(scans.filter((x) => x.result === 'accepted' && x.direction === 'entry' && x.ticketId).map((x) => [x.ticketId!, x.method]));
    const typeName = (id?: string) => e.ticketTypes?.find((t) => t.id === id)?.name ?? 'General';
    const users = [...new Set(tickets.map((t) => t.userId).filter((x): x is string => !!x))];
    const enrol = new Map(d.profiles ? await Promise.all(users.map(async (u) => [u, (await d.profiles!.get(u)).enrollmentNo] as const)) : []);
    const rows = tickets.map((t) => {
      const reg = t.registrationId ? byTicket.get(t.ticketId) ?? null : null;
      return {
        registrationId: t.registrationId ?? t.ticketId, displayName: t.name, enrollmentNo: (t.userId && enrol.get(t.userId)) || null, ticketType: typeName(t.ticketTypeId),
        registrationStatus: reg?.status ?? (t.revoked ? 'cancelled' : 'confirmed'), ticketStatus: ticketStatusOf(t, reg),
        attendanceStatus: attendanceOf(e, t, reg), firstEntryAt: t.enteredAt ?? null, entryMethod: method.get(t.ticketId) ?? null,
      };
    });
    const ticketless = regs.filter((r) => r.status !== 'confirmed' && !(r.ticketId && tickets.some((t) => t.ticketId === r.ticketId)));
    rows.push(...ticketless.map((r) => ({
      registrationId: r.registrationId, displayName: r.name, enrollmentNo: null, ticketType: typeName(r.ticketTypeId), registrationStatus: r.status,
      ticketStatus: ticketStatusOf(null, r), attendanceStatus: 'not_applicable' as Attendance, firstEntryAt: null, entryMethod: null,
    })));
    return rows;
  }

  async function summary(e: EventItem) {
    const rows = await participants(e);
    const confirmed = rows.filter((r) => r.registrationStatus === 'confirmed').length;
    const attended = rows.filter((r) => r.attendanceStatus === 'attended').length, noShows = rows.filter((r) => r.attendanceStatus === 'no_show').length;
    return {
      eventId: e.eventId, title: e.title, eventStatus: e.status, confirmed, attended, noShows, attendancePct: pct(attended, confirmed), noShowPct: pct(noShows, confirmed),
      waitlisted: rows.filter((r) => r.registrationStatus === 'waitlisted').length,
    };
  }

  const widget = (id: string, title: string, kind: 'stat' | 'series' | 'table', data: unknown) => ({ id, title, kind, data });
  const totals = (rows: Awaited<ReturnType<typeof summary>>[]) => {
    const t = rows.reduce((a, r) => ({ events: a.events + 1, confirmed: a.confirmed + r.confirmed, attended: a.attended + r.attended, noShows: a.noShows + r.noShows, waitlisted: a.waitlisted + r.waitlisted }), { events: 0, confirmed: 0, attended: 0, noShows: 0, waitlisted: 0 });
    return { ...t, attendancePct: pct(t.attended, t.confirmed), noShowPct: pct(t.noShows, t.confirmed) };
  };
  async function entryTrend(events: EventItem[], r: Range) {
    const tickets = (await Promise.all(events.map((e) => store.listTickets(e.eventId)))).flat();
    return count(tickets.map((t) => t.enteredAt), r);
  }
  async function openConflicts(events: EventItem[]) {
    return (await Promise.all(events.map((e) => store.listConflicts(e.eventId)))).flat().filter((c) => c.status === 'open').length;
  }

  async function studentRows(userId: string) {
    const regs = await d.registrations.listMine(userId);
    return Promise.all(regs.map(async (r) => {
      const [e, t] = await Promise.all([store.getEvent(r.eventId), r.ticketId ? d.registrations.getTicket(r.eventId, r.ticketId) : null]);
      return {
        registrationId: r.registrationId, eventId: r.eventId, eventTitle: e?.title ?? 'Event', eventStatus: e?.status ?? 'unknown',
        startsAt: e?.startsAt ?? null, endsAt: e?.endsAt ?? null, registrationStatus: r.status, ticketStatus: ticketStatusOf(t, r),
        attendanceStatus: e ? attendanceOf(e, t, r) : 'not_applicable' as Attendance, firstEntryAt: t?.enteredAt ?? null, registeredAt: r.createdAt,
      };
    }));
  }

  const studentDashboard: Handler = async ({ principal }) => {
    const rows = await studentRows(user(principal).userId);
    const live = rows.filter((r) => r.registrationStatus !== 'cancelled');
    return { role: 'student', widgets: [
      widget('summary', 'Registrations, attendance and tickets', 'stat', {
        registrations: live.length, attended: rows.filter((r) => r.attendanceStatus === 'attended').length, noShows: rows.filter((r) => r.attendanceStatus === 'no_show').length,
        validTickets: rows.filter((r) => r.ticketStatus === 'valid').length, waitlisted: rows.filter((r) => r.registrationStatus === 'waitlisted').length,
      }),
      widget('upcoming', 'Upcoming registered events', 'table', live.filter((r) => ['upcoming', 'in_progress', 'awaiting_completion'].includes(r.attendanceStatus) || r.registrationStatus === 'waitlisted')),
      widget('attendance-history', 'Events attended', 'table', rows.filter((r) => r.attendanceStatus === 'attended')),
      widget('recent-registrations', 'Latest registrations with ticket and attendance status', 'table', rows.slice(0, 10)),
    ] };
  };

  const organizerDashboard: Handler = async ({ principal, query }) => {
    const u = user(principal);
    const mine = (await store.listEvents()).filter((e) => e.ownerSub === u.userId || u.roles.includes('admin'));
    const rows = await Promise.all(mine.map(summary));
    return { role: 'organizer', widgets: [
      widget('totals', 'Tickets and attendance across your events', 'stat', { ...totals(rows), openConflicts: await openConflicts(mine) }),
      widget('lifecycle', 'Events by status', 'stat', Object.fromEntries([...new Set(mine.map((e) => e.status))].map((st) => [st, mine.filter((e) => e.status === st).length]))),
      widget('performance', 'Event performance (attendance and no-shows)', 'table', rows),
      widget('entries', 'Gate entries over time', 'series', await entryTrend(mine, query as Range)),
    ] };
  };

  const facultyDashboard: Handler = async ({ principal }) => {
    const u = user(principal);
    const assigned = (await store.listEvents()).filter((e) => e.facultyIds?.includes(u.userId));
    const rows = await Promise.all(assigned.map(summary));
    return { role: 'faculty', widgets: [
      widget('totals', 'Attendance across your assigned events', 'stat', totals(rows)),
      widget('attendance', 'Attendance per event', 'table', rows.map(({ waitlisted: _w, ...r }) => r)),
    ] };
  };

  const adminDashboard: Handler = async ({ principal, query }) => {
    const u = user(principal);
    if (!u.roles.includes('admin')) throw new AppError('FORBIDDEN', 'Your role does not permit this action.');
    const all = await store.listEvents();
    const rows = await Promise.all(all.map(summary));
    return { role: 'admin', widgets: [
      widget('platform', 'Platform totals', 'stat', { ...totals(rows), organizers: new Set(all.map((e) => e.ownerSub)).size, openConflicts: await openConflicts(all), openReports: d.openReports ? await d.openReports() : null }),
      widget('lifecycle', 'Events by status', 'stat', Object.fromEntries([...new Set(all.map((e) => e.status))].map((st) => [st, all.filter((e) => e.status === st).length]))),
      widget('top-events', 'Events by confirmed registrations', 'table', [...rows].sort((a, b) => b.confirmed - a.confirmed).slice(0, 10)),
      widget('entries', 'Gate entries over time', 'series', await entryTrend(all, query as Range)),
    ] };
  };

  const eventMetric: Handler = async ({ principal, params, query }) => {
    const metric = params.metric as Metric;
    const { e, facultyOnly } = await readable(principal, params.eventId!);
    if (facultyOnly && !FACULTY_METRICS.has(metric)) throw new AppError('NOT_FOUND', 'Event not found.');
    const r = query as Range;
    const points = await (async () => {
      switch (metric) {
        case 'registrations': return count((await d.registrations.listForEvent(e.eventId)).map((x) => x.createdAt), r);
        // imported tickets carry no issue time, so this counts self-registered tickets by confirmation time
        case 'tickets': return count((await d.registrations.listForEvent(e.eventId)).filter((x) => x.status === 'confirmed').map((x) => x.createdAt), r);
        case 'attendance': return count((await store.listTickets(e.eventId)).map((t) => t.enteredAt), r);
        case 'no-shows': { const n = (await summary(e)).noShows; return n ? [{ bucket: bucketOf(e.endsAt ?? nowIso(), r.timezone, r.granularity), value: n }] : []; }
        case 'gates': {
          const [gates, tickets] = await Promise.all([store.listGates(e.eventId), store.listTickets(e.eventId)]);
          return gates.flatMap((g) => count(tickets.filter((t) => t.entryGateId === g.gateId).map((t) => t.enteredAt), r, g.name));
        }
        case 'scan-conflicts': return count((await store.listConflicts(e.eventId)).map((c) => c.detectedAt), r);
        default: return []; // engagement and assistant data are not recorded in this deployment
      }
    })();
    return { metric, points };
  };

  const gateReport: Handler = async ({ principal, params, query }) => {
    const { e } = await readable(principal, params.eventId!);
    const r = query as Range;
    const [gates, scans, conflicts] = await Promise.all([store.listGates(e.eventId), store.listScans(e.eventId), store.listConflicts(e.eventId)]);
    const lag = (x: ScanRecord) => Math.max(0, (Date.parse(x.receivedAt) - Date.parse(x.scannedAt)) / 1000);
    return {
      eventId: e.eventId,
      gates: gates.map((g) => {
        const mine = scans.filter((x) => x.gateId === g.gateId);
        const ok = mine.filter((x) => x.result === 'accepted');
        const offline = mine.filter((x) => x.method === 'qr_offline');
        const lags = offline.map(lag);
        return {
          gateId: g.gateId, name: g.name, status: g.status, entries: ok.filter((x) => x.direction === 'entry').length,
          uniqueEntrants: new Set(ok.filter((x) => x.direction === 'entry').map((x) => x.ticketId)).size, exits: ok.filter((x) => x.direction === 'exit').length,
          scanAttempts: mine.length, successfulScans: ok.length, rejectedScans: mine.length - ok.length, duplicateScans: mine.filter((x) => x.result === 'duplicate').length,
          offline: {
            scans: offline.length, localDecisionMismatches: offline.filter((x) => x.localResult && x.localResult !== x.result).length,
            maxSyncLagSeconds: lags.length ? Math.round(Math.max(...lags)) : null, avgSyncLagSeconds: lags.length ? Math.round(lags.reduce((a, b) => a + b, 0) / lags.length) : null,
          },
        };
      }),
      trend: gates.flatMap((g) => count(scans.filter((x) => x.gateId === g.gateId && x.result === 'accepted' && x.direction === 'entry').map((x) => x.scannedAt), r).map((p) => ({ bucket: p.bucket, gateId: g.gateId, entries: p.value }))),
      scanOutcomes: [...new Set(scans.map((x) => x.result))].map((result) => ({ result, count: scans.filter((x) => x.result === result).length })),
      offlineConflicts: conflicts.length,
      notes: scans.length ? [] : ['No scans recorded yet.'],
    };
  };

  const participantReport: Handler = async ({ principal, params, query }) => {
    const q = query as z.infer<typeof s.ParticipantsQuery>;
    const { e } = await readable(principal, params.eventId!);
    return page((await participants(e)).filter((p) => !q.status || p.attendanceStatus === q.status), q);
  };

  const attendanceCsv: Handler = async ({ principal, params, query }) => {
    const q = query as z.infer<typeof s.AttendanceCsvQuery>;
    const { e } = await readable(principal, params.eventId!);
    const rows = (await participants(e)).filter((p) => !q.status || p.attendanceStatus === q.status);
    return toCsv(['registration_id', 'name', 'enrollment_no', 'ticket_type', 'registration_status', 'ticket_status', 'attendance_status', 'first_entry_at', 'entry_method'],
      rows.map((p) => [p.registrationId, p.displayName, p.enrollmentNo, p.ticketType, p.registrationStatus, p.ticketStatus, p.attendanceStatus, p.firstEntryAt, p.entryMethod]));
  };

  const scanConflicts: Handler = async ({ principal, query }) => {
    const u = user(principal);
    const q = query as z.infer<typeof s.ConflictQuery>;
    const events = (await store.listEvents()).filter((e) => isOwner(e, u) && (!q.eventId || e.eventId === q.eventId));
    const items = (await Promise.all(events.map(async (e) => {
      const [conflicts, scans, gates] = await Promise.all([store.listConflicts(e.eventId), store.listScans(e.eventId), store.listGates(e.eventId)]);
      const gateName = new Map(gates.map((g) => [g.gateId, g.name]));
      return conflicts.map((c) => ({
        id: c.id, eventId: e.eventId, eventTitle: e.title, kind: c.kind, status: c.status, ticketId: c.ticketId, detectedAt: c.detectedAt,
        scans: scans.filter((x) => c.scanIds.includes(x.scanId)).map((x) => ({
          scanId: x.scanId, gateId: x.gateId, gateName: gateName.get(x.gateId) ?? 'Gate', deviceId: x.deviceId, deviceName: null,
          direction: x.direction, method: x.method, result: x.result, localResult: x.localResult ?? null, scannedAt: x.scannedAt,
        })),
        resolution: { resolvedBy: c.resolvedBy ?? null, resolvedAt: c.resolvedAt ?? null, note: c.note ?? null },
        history: [{ action: 'detected', at: c.detectedAt, by: null, note: null }, ...(c.resolvedAt ? [{ action: c.status, at: c.resolvedAt, by: c.resolvedBy ?? null, note: c.note ?? null }] : [])],
      }));
    }))).flat()
      .filter((c) => (!q.status || c.status === q.status) && (!q.kind || c.kind === q.kind) && (!q.gateId || c.scans.some((x) => x.gateId === q.gateId)) && (!q.from && !q.to ? true : inRange(c.detectedAt, q)))
      .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
    return page(items, q);
  };

  /** Gates the caller volunteers at, across events (VOL# items; no per-user index, so every event is read). */
  const volunteerDashboard: Handler = async ({ principal }) => {
    const u = user(principal);
    const events = await store.listEvents();
    const mine = (await Promise.all(events.map(async (e) => ({ e, gates: (await store.listVolunteers(e.eventId)).filter((v) => v.userId === u.userId).map((v) => v.gateId) }))))
      .filter((x) => x.gates.length);
    const rows = await Promise.all(mine.map(async ({ e, gates }) => {
      const [all, conflicts] = await Promise.all([store.listGates(e.eventId), store.listConflicts(e.eventId)]);
      return all.filter((g) => gates.includes(g.gateId)).map((g) => ({
        event: e.title, gate: g.name, status: g.status, inside: g.inside, entries: g.entries, capacity: g.capacity,
        openConflicts: conflicts.filter((c) => c.status === 'open').length,
      }));
    }));
    const gates = rows.flat();
    return { role: 'volunteer', widgets: [
      widget('summary', 'Your gates', 'stat', { gates: gates.length, inside: gates.reduce((n, g) => n + g.inside, 0), entries: gates.reduce((n, g) => n + g.entries, 0) }),
      widget('gates', 'Live gate status', 'table', gates),
    ] };
  };

  const organizerFollowers: Handler = async ({ principal, params, query }) => {
    const u = user(principal);
    const o = d.organizers ? await d.organizers.getOrganizer(params.organizerId!) : null;
    if (!o || !(o.ownerSub === u.userId || u.roles.includes('admin'))) throw new AppError('NOT_FOUND', 'Organizer not found.');
    const r = query as Range;
    const since = r.from ? new Date(r.from).toISOString() : new Date(Date.parse(nowIso()) - 30 * 86_400_000).toISOString();
    const [followers, moves, indexed] = await Promise.all([d.organizers!.listFollowers(o.id), d.organizers!.followerEvents(o.id, since), d.organizers!.listIndexedEvents(o.id)]);
    const series = count(followers.map((f) => f.followedAt), { ...r, from: since });
    let running = followers.filter((f) => f.followedAt < since).length;
    const start = running;
    const events = (await Promise.all(indexed.map((x) => store.getEvent(x.eventId)))).filter((e): e is EventItem => !!e);
    const perf = await Promise.all(events.map(summary));
    return {
      organizerId: o.id, totalFollowers: o.followerCount,
      growth: { followersAtStart: start, newFollowers: moves.gained, followersAtEnd: o.followerCount },
      series: series.map((p) => ({ bucket: p.bucket, newFollowers: p.value, cumulative: (running += p.value) })),
      profileEngagement: [],
      registrations: { total: perf.reduce((n, p) => n + p.confirmed + p.waitlisted, 0), confirmed: perf.reduce((n, p) => n + p.confirmed, 0) },
      eventPerformance: perf,
      notes: [`${moves.lost} unfollows since ${since.slice(0, 10)}.`, 'Profile views are not recorded in this deployment.'],
    };
  };

  /** Assistant outcomes per event the caller manages: unanswered questions, FAQs and knowledge versions. */
  const assistantStats: Handler = async ({ principal, query }) => {
    const u = user(principal);
    const q = query as { eventId?: string };
    const events = (await store.listEvents()).filter((e) => isOwner(e, u) && (!q.eventId || e.eventId === q.eventId));
    const per = d.ai ? await Promise.all(events.map(async (e) => {
      const [un, faqs, k] = await Promise.all([d.ai!.listUnanswered(e.eventId), d.ai!.listFaqs(e.eventId), d.ai!.listKnowledge(e.eventId)]);
      return { eventId: e.eventId, title: e.title, unansweredOpen: un.filter((x) => x.status === 'open').length, answeredByOrganiser: un.filter((x) => x.status === 'answered').length, approvedFaqs: faqs.filter((f) => f.status === 'approved').length, knowledgeVersions: k.length };
    })) : [];
    return { events: per, totals: { unansweredOpen: per.reduce((n, p) => n + p.unansweredOpen, 0), approvedFaqs: per.reduce((n, p) => n + p.approvedFaqs, 0) } };
  };

  const unansweredQuestions: Handler = async ({ principal, query }) => {
    const u = user(principal);
    const q = query as z.infer<typeof s.UnansweredQuery>;
    const events = (await store.listEvents()).filter((e) => isOwner(e, u) && (!q.eventId || e.eventId === q.eventId));
    const rows = d.ai ? (await Promise.all(events.map(async (e) => (await d.ai!.listUnanswered(e.eventId)).map((x) => ({ id: x.id, eventId: e.eventId, eventTitle: e.title, question: x.question, status: x.status, askedAt: x.askedAt, forwardedAt: x.askedAt })))))
      .flat().filter((x) => !q.status || x.status === q.status).sort((a, b) => b.askedAt.localeCompare(a.askedAt)) : [];
    return page(rows, q);
  };

  /** Reports are small at campus scale, so the file is built at once; the record is still kept so the link can be fetched again. */
  const createExport: Handler = async ({ principal, body }) => {
    const u = user(principal);
    if (!d.exports) throw new AppError('UNPROCESSABLE', 'Report files are not configured on this deployment (POSTER_BUCKET).');
    const b = body as z.infer<typeof s.CreateExportBody>;
    let csv: string;
    if (b.type === 'attendance' || b.type === 'registrations') {
      if (!b.eventId) throw new AppError('VALIDATION_FAILED', 'eventId is required for this report.');
      const { e, facultyOnly } = await readable(principal, b.eventId);
      if (facultyOnly && b.type !== 'attendance') throw new AppError('NOT_FOUND', 'Event not found.');
      const rows = await participants(e);
      csv = b.type === 'attendance'
        ? toCsv(['registration_id', 'name', 'enrollment_no', 'ticket_type', 'registration_status', 'ticket_status', 'attendance_status', 'first_entry_at', 'entry_method'],
          rows.map((p) => [p.registrationId, p.displayName, p.enrollmentNo, p.ticketType, p.registrationStatus, p.ticketStatus, p.attendanceStatus, p.firstEntryAt, p.entryMethod]))
        : toCsv(['registration_id', 'name', 'ticket_type', 'registration_status', 'ticket_status'], rows.map((p) => [p.registrationId, p.displayName, p.ticketType, p.registrationStatus, p.ticketStatus]));
    } else if (b.type === 'scan_conflicts') {
      const items = (await scanConflicts({ principal, query: { limit: 10_000, eventId: b.eventId } } as never) as { items: { id: string; eventTitle: string; kind: string; status: string; ticketId: string | null; detectedAt: string }[] }).items;
      csv = toCsv(['conflict_id', 'event', 'kind', 'status', 'ticket_id', 'detected_at'], items.map((c) => [c.id, c.eventTitle, c.kind, c.status, c.ticketId, c.detectedAt]));
    } else {
      throw new AppError('UNPROCESSABLE', `${b.type} reports are not available in this deployment (that activity is not recorded).`);
    }
    const id = randomUUID();
    const key = `uploads/exports/${id}.csv`;
    const x: ExportItem = { id, requestedBy: u.userId, type: b.type, eventId: b.eventId ?? null, status: 'ready', key, createdAt: nowIso() };
    try { await d.exports.put(key, csv); } catch (e) { Object.assign(x, { status: 'failed', key: null, error: (e as Error).message }); }
    await d.exports.save(x);
    return { id, type: x.type, status: x.status, downloadUrl: x.key ? d.exports.downloadUrl(x.key) : null, createdAt: x.createdAt };
  };

  const getExport: Handler = async ({ principal, params }) => {
    const u = user(principal);
    const x = d.exports ? await d.exports.get(params.exportId!) : null;
    if (!x || x.requestedBy !== u.userId) throw new AppError('NOT_FOUND', 'Export not found.');
    return { id: x.id, type: x.type, status: x.status, downloadUrl: x.key ? d.exports!.downloadUrl(x.key) : null, createdAt: x.createdAt };
  };

  return {
    'analytics.volunteerDashboard': volunteerDashboard, 'analytics.organizerFollowers': organizerFollowers,
    'analytics.assistantStats': assistantStats, 'analytics.unansweredQuestions': unansweredQuestions,
    'analytics.createExport': createExport, 'analytics.getExport': getExport,
    'analytics.studentDashboard': studentDashboard,
    'analytics.studentHistory': async ({ principal, query }) => {
      const q = query as z.infer<typeof s.StudentHistoryQuery>;
      return page((await studentRows(user(principal).userId)).filter((r) => !q.status || r.attendanceStatus === q.status), q);
    },
    'analytics.organizerDashboard': organizerDashboard, 'analytics.facultyDashboard': facultyDashboard, 'analytics.adminDashboard': adminDashboard,
    'analytics.eventMetric': eventMetric, 'analytics.gateReport': gateReport, 'analytics.participantReport': participantReport,
    'analytics.attendanceCsv': attendanceCsv, 'analytics.scanConflicts': scanConflicts,
  };
}
