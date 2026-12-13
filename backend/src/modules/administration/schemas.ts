import { z } from 'zod';
import { AUDIT_CATEGORIES, REPORT_STATUSES, REPORT_TARGET_TYPES } from '../../shared/types';
import { IdSchema, IsoDateTime, PaginationQuery, UserIdSchema } from '../../shared/validation';

export const DecisionBody = z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(1000).optional() })
  .refine((d) => d.decision === 'approve' || (d.note?.length ?? 0) >= 3, { message: 'A note is required when rejecting', path: ['note'] });
export const PendingItem = z.object({ id: IdSchema, subjectId: UserIdSchema, subjectName: z.string(), submittedAt: IsoDateTime });
export const ModerateEventBody = z.object({ action: z.enum(['unpublish', 'cancel']), reason: z.string().trim().min(3).max(1000) });
export const SuspendUserBody = z.object({ reason: z.string().trim().min(3).max(1000), until: IsoDateTime.optional() });
export const FileReportBody = z.object({
  targetType: z.enum(REPORT_TARGET_TYPES), targetId: UserIdSchema, // users are Cognito subs, not RFC 4122 UUIDs
  reason: z.string().trim().min(3).max(2000),
});
export const ReportSchema = FileReportBody.extend({
  id: IdSchema, reporterId: UserIdSchema, status: z.enum(REPORT_STATUSES), createdAt: IsoDateTime,
});
export const ResolveReportBody = z.object({ resolution: z.enum(['resolved', 'dismissed']), note: z.string().trim().max(1000).optional() });
export const ListReportsQuery = PaginationQuery.extend({ status: z.enum(REPORT_STATUSES).optional() });
export const AuditLogQuery = PaginationQuery.extend({
  category: z.enum(AUDIT_CATEGORIES).optional(), actorId: UserIdSchema.optional(), from: IsoDateTime.optional(), to: IsoDateTime.optional(),
});
export const AuditLogEntry = z.object({
  id: z.string(), category: z.enum(AUDIT_CATEGORIES), action: z.string(), actorUserId: UserIdSchema.nullable(),
  targetType: z.string().nullable(), targetId: z.string().nullable(), createdAt: IsoDateTime,
});
export const ActivitySummary = z.object({
  windowMinutes: z.number().int(), signIns: z.number().int(), registrations: z.number().int(),
  scans: z.number().int(), openReports: z.number().int(), errorRate: z.number(),
});
