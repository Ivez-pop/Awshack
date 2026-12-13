import { z } from 'zod';
import { ActivitySummary, AuditLogEntry, DecisionBody, FileReportBody, ModerateEventBody, PendingItem, ReportSchema, ResolveReportBody, SuspendUserBody } from '@contracts/modules/administration/schemas';
import { OkMessage } from '@contracts/shared/validation';
import type { ApiClient } from './client';

/** Admin console calls, plus filing a report (any signed-in user). */
export const adminApi = (api: ApiClient) => ({
  activity: (signal?: AbortSignal) => api.request('GET', '/v1/admin/activity', { schema: ActivitySummary, signal }),
  eventApprovals: (signal?: AbortSignal) => api.request('GET', '/v1/admin/event-approvals', { query: { limit: 100 }, schema: z.array(PendingItem), signal }),
  decideEvent: (eventId: string, body: z.input<typeof DecisionBody>) => api.request('POST', `/v1/admin/event-approvals/${eventId}/decision`, { body, schema: OkMessage }),
  verifications: (signal?: AbortSignal) => api.request('GET', '/v1/admin/organizer-verifications', { query: { limit: 100 }, schema: z.array(PendingItem), signal }),
  decideVerification: (id: string, body: z.input<typeof DecisionBody>) => api.request('POST', `/v1/admin/organizer-verifications/${id}/decision`, { body, schema: OkMessage }),
  moderateEvent: (eventId: string, body: z.input<typeof ModerateEventBody>) => api.request('POST', `/v1/admin/events/${eventId}/moderation`, { body, schema: OkMessage }),
  suspend: (userId: string, body: z.input<typeof SuspendUserBody>) => api.request('POST', `/v1/admin/users/${encodeURIComponent(userId)}/suspension`, { body, schema: OkMessage }),
  liftSuspension: (userId: string) => api.request('DELETE', `/v1/admin/users/${encodeURIComponent(userId)}/suspension`, { schema: OkMessage }),
  reports: (status: 'open' | 'resolved' | 'dismissed' | undefined, signal?: AbortSignal) => api.request('GET', '/v1/admin/reports', { query: { limit: 100, status }, schema: z.array(ReportSchema), signal }),
  resolveReport: (id: string, body: z.input<typeof ResolveReportBody>) => api.request('POST', `/v1/admin/reports/${id}/resolution`, { body, schema: ReportSchema }),
  auditLog: (signal?: AbortSignal) => api.request('GET', '/v1/admin/audit-logs', { query: { limit: 100 }, schema: z.array(AuditLogEntry), signal }),
  fileReport: (body: z.input<typeof FileReportBody>) => api.request('POST', '/v1/reports', { body, schema: ReportSchema }),
});
