import { z } from 'zod';
import { ANALYTICS_METRICS, CONFLICT_KINDS, CONFLICT_STATUSES, EXPORT_STATUSES, EXPORT_TYPES, SCAN_DIRECTIONS, SCAN_METHODS, SCAN_RESULTS } from '../../shared/types';
import { IdSchema, IsoDateTime, PaginationQuery } from '../../shared/validation';

export { ANALYTICS_METRICS };

const MAX_HOURLY_SPAN_MS = 31 * 24 * 3600 * 1000;

const isTimeZone = (tz: string) => {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
};
const Timezone = z.string().max(64).refine(isTimeZone, 'Unknown IANA time zone').default('UTC');

/** Shared by every time-ranged query. Day/hour buckets are cut in `timezone`, so a "day" matches the campus day. */
const rangeShape = {
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  timezone: Timezone,
  granularity: z.enum(['hour', 'day']).default('day'),
};
type RangeFields = { from?: string; to?: string; granularity: 'hour' | 'day' };
const checkRange = (v: RangeFields, ctx: z.RefinementCtx) => {
  const from = v.from ? Date.parse(v.from) : undefined;
  const to = v.to ? Date.parse(v.to) : undefined;
  if (from !== undefined && to !== undefined && to <= from) ctx.addIssue({ code: 'custom', path: ['to'], message: '`to` must be after `from`.' });
  // Hourly buckets over a long span would return thousands of points; require an explicit short window instead.
  if (v.granularity === 'hour' && (from === undefined || to === undefined || to - from > MAX_HOURLY_SPAN_MS)) {
    ctx.addIssue({ code: 'custom', path: ['granularity'], message: 'Hourly granularity needs `from` and `to` no more than 31 days apart.' });
  }
};
const ranged = <T extends z.ZodRawShape>(extra: T) => z.object({ ...rangeShape, ...extra }).superRefine((v, ctx) => checkRange(v as RangeFields, ctx));

export const MetricParams = z.object({ eventId: IdSchema, metric: z.enum(ANALYTICS_METRICS) });
export const MetricQuery = ranged({});
export const MetricSeries = z.object({
  metric: z.enum(ANALYTICS_METRICS),
  points: z.array(z.object({ bucket: IsoDateTime, value: z.number(), dimension: z.string().optional() })),
});
/** Dashboards differ per role; the shape is a list of widgets so the web renders them generically. */
export const DashboardSchema = z.object({
  role: z.enum(['student', 'organizer', 'volunteer', 'faculty', 'admin']),
  widgets: z.array(z.object({ id: z.string(), title: z.string(), kind: z.enum(['stat', 'series', 'table']), data: z.unknown() })),
});
export const CreateExportBody = z.object({
  type: z.enum(EXPORT_TYPES), eventId: IdSchema.optional(), from: IsoDateTime.optional(), to: IsoDateTime.optional(),
});
export const ExportSchema = z.object({
  id: IdSchema, type: z.enum(EXPORT_TYPES), status: z.enum(EXPORT_STATUSES), downloadUrl: z.url().nullable(), createdAt: IsoDateTime,
});

// ---- Dashboards ------------------------------------------------------------------------------------------------

export const DashboardQuery = ranged({});
export const AdminDashboardQuery = ranged({ activeWindowDays: z.coerce.number().int().min(1).max(365).default(30) });

export const ATTENDANCE_STATUSES = ['attended', 'no_show', 'upcoming', 'in_progress', 'awaiting_completion', 'not_applicable'] as const;
export const StudentHistoryQuery = PaginationQuery.extend({ status: z.enum(ATTENDANCE_STATUSES).optional() });
export const StudentHistoryItem = z.object({
  registrationId: IdSchema, eventId: IdSchema, eventTitle: z.string(), eventStatus: z.string(),
  startsAt: IsoDateTime.nullable(), endsAt: IsoDateTime.nullable(),
  registrationStatus: z.string(), ticketStatus: z.enum(['valid', 'revoked', 'expired', 'inactive', 'none']),
  attendanceStatus: z.enum(ATTENDANCE_STATUSES), firstEntryAt: IsoDateTime.nullable(), registeredAt: IsoDateTime,
});

// ---- Per-event reports -----------------------------------------------------------------------------------------

export const EventReportParams = z.object({ eventId: IdSchema });
export const GateReportQuery = ranged({});
export const GateReport = z.object({
  eventId: IdSchema,
  gates: z.array(z.object({
    gateId: IdSchema, name: z.string(), status: z.string(),
    entries: z.number(), uniqueEntrants: z.number(), exits: z.number(),
    scanAttempts: z.number(), successfulScans: z.number(), rejectedScans: z.number(), duplicateScans: z.number(),
    offline: z.object({ scans: z.number(), localDecisionMismatches: z.number(), maxSyncLagSeconds: z.number().nullable(), avgSyncLagSeconds: z.number().nullable() }),
  })),
  trend: z.array(z.object({ bucket: IsoDateTime, gateId: IdSchema, entries: z.number() })),
  scanOutcomes: z.array(z.object({ result: z.enum(SCAN_RESULTS), count: z.number() })),
  offlineConflicts: z.number(),
  notes: z.array(z.string()),
});

export const ParticipantsQuery = PaginationQuery.extend({ status: z.enum(ATTENDANCE_STATUSES).optional() });
export const ParticipantItem = z.object({
  registrationId: IdSchema, displayName: z.string(), enrollmentNo: z.string().nullable(), ticketType: z.string(),
  registrationStatus: z.string(), ticketStatus: z.enum(['valid', 'revoked', 'expired', 'inactive', 'none']),
  attendanceStatus: z.enum(ATTENDANCE_STATUSES), firstEntryAt: IsoDateTime.nullable(), entryMethod: z.enum(SCAN_METHODS).nullable(),
});
export const AttendanceSummary = z.object({
  eventId: IdSchema, title: z.string(), eventStatus: z.string(),
  confirmed: z.number(), attended: z.number(), noShows: z.number(), attendancePct: z.number().nullable(), noShowPct: z.number().nullable(),
});

// ---- Scan conflicts --------------------------------------------------------------------------------------------

export const ConflictQuery = PaginationQuery.extend({
  eventId: IdSchema.optional(), gateId: IdSchema.optional(),
  status: z.enum(CONFLICT_STATUSES).optional(), kind: z.enum(CONFLICT_KINDS).optional(),
  from: IsoDateTime.optional(), to: IsoDateTime.optional(),
}).superRefine((v, ctx) => {
  if (v.from && v.to && Date.parse(v.to) <= Date.parse(v.from)) ctx.addIssue({ code: 'custom', path: ['to'], message: '`to` must be after `from`.' });
});
export const ConflictItem = z.object({
  id: IdSchema, eventId: IdSchema, eventTitle: z.string(), kind: z.enum(CONFLICT_KINDS), status: z.enum(CONFLICT_STATUSES),
  ticketId: IdSchema.nullable(), detectedAt: IsoDateTime,
  scans: z.array(z.object({
    scanId: IdSchema, gateId: IdSchema, gateName: z.string(), deviceId: IdSchema.nullable(), deviceName: z.string().nullable(),
    direction: z.enum(SCAN_DIRECTIONS), method: z.enum(SCAN_METHODS), result: z.enum(SCAN_RESULTS), localResult: z.string().nullable(), scannedAt: IsoDateTime,
  })),
  resolution: z.object({ resolvedBy: IdSchema.nullable(), resolvedAt: IsoDateTime.nullable(), note: z.string().nullable() }),
  history: z.array(z.object({ action: z.string(), at: IsoDateTime, by: IdSchema.nullable(), note: z.string().nullable() })),
});

// ---- Organizer growth ------------------------------------------------------------------------------------------

export const OrganizerParams = z.object({ organizerId: IdSchema });
export const FollowerQuery = ranged({});
export const FollowerStats = z.object({
  organizerId: IdSchema, totalFollowers: z.number(),
  growth: z.object({ followersAtStart: z.number().nullable(), newFollowers: z.number(), followersAtEnd: z.number() }),
  series: z.array(z.object({ bucket: IsoDateTime, newFollowers: z.number(), cumulative: z.number() })),
  profileEngagement: z.array(z.object({ kind: z.string(), count: z.number() })),
  registrations: z.object({ total: z.number(), confirmed: z.number() }),
  eventPerformance: z.array(z.unknown()),
  notes: z.array(z.string()),
});

// ---- Assistant analytics ---------------------------------------------------------------------------------------

export const AssistantQuery = ranged({ eventId: IdSchema.optional() });
export const UnansweredQuery = PaginationQuery.extend({
  eventId: IdSchema.optional(), status: z.enum(['open', 'answered', 'dismissed']).optional(),
});
export const UnansweredItem = z.object({
  id: IdSchema, eventId: IdSchema, eventTitle: z.string(), question: z.string(),
  status: z.enum(['open', 'answered', 'dismissed']), askedAt: IsoDateTime, forwardedAt: IsoDateTime.nullable(),
});

// ---- Admin platform --------------------------------------------------------------------------------------------

export const PlatformQuery = AdminDashboardQuery;

// ---- Attendance CSV --------------------------------------------------------------------------------------------

export const AttendanceCsvQuery = z.object({ status: z.enum(ATTENDANCE_STATUSES).optional() });

/** Free-form aggregate payload; the fields are documented in docs/modules/MODULES.md. */
export const AssistantStats = z.record(z.string(), z.unknown());
