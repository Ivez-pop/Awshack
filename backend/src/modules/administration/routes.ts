import { defineModule } from '../../shared';
import { OkMessage } from '../../shared/validation';
import * as v from './schemas';

const admin = { roles: ['admin'] } as const;

export const administrationModule = defineModule({
  number: 10,
  id: 'administration',
  name: 'Administration & Moderation',
  routes: [
    { name: 'listOrganizerVerifications', method: 'GET', path: '/v1/admin/organizer-verifications', summary: 'Pending organizer verifications', auth: admin, response: { schema: v.PendingItem, list: true } },
    { name: 'decideOrganizerVerification', method: 'POST', path: '/v1/admin/organizer-verifications/{verificationId}/decision', summary: 'Approve or reject (audited)', auth: admin, body: v.DecisionBody, response: { status: 200, schema: OkMessage } },
    { name: 'listEventApprovals', method: 'GET', path: '/v1/admin/event-approvals', summary: 'Events awaiting approval', auth: admin, response: { schema: v.PendingItem, list: true } },
    { name: 'decideEventApproval', method: 'POST', path: '/v1/admin/event-approvals/{eventId}/decision', summary: 'Approve or reject an event (audited)', auth: admin, body: v.DecisionBody, response: { status: 200, schema: OkMessage } },
    { name: 'moderateEvent', method: 'POST', path: '/v1/admin/events/{eventId}/moderation', summary: 'Unpublish or cancel a published event', auth: admin, body: v.ModerateEventBody, response: { status: 200, schema: OkMessage } },
    { name: 'suspendUser', method: 'POST', path: '/v1/admin/users/{userId}/suspension', summary: 'Suspend a user and revoke their sessions', auth: admin, body: v.SuspendUserBody, response: { status: 200, schema: OkMessage } },
    { name: 'liftSuspension', method: 'DELETE', path: '/v1/admin/users/{userId}/suspension', summary: 'Lift a suspension', auth: admin, response: { status: 200, schema: OkMessage } },
    { name: 'fileReport', method: 'POST', path: '/v1/reports', summary: 'File a report or complaint', auth: 'authenticated', rateLimit: { max: 10, windowSeconds: 60 }, body: v.FileReportBody, response: { status: 202, schema: v.ReportSchema } },
    { name: 'listReports', method: 'GET', path: '/v1/admin/reports', summary: 'Reports and complaints', auth: admin, query: v.ListReportsQuery, response: { schema: v.ReportSchema, list: true } },
    { name: 'resolveReport', method: 'POST', path: '/v1/admin/reports/{reportId}/resolution', summary: 'Resolve or dismiss a report', auth: admin, body: v.ResolveReportBody, response: { status: 200, schema: v.ReportSchema } },
    { name: 'listAuditLogs', method: 'GET', path: '/v1/admin/audit-logs', summary: 'Authentication and administrative audit logs (read-only)', auth: admin, query: v.AuditLogQuery, response: { schema: v.AuditLogEntry, list: true } },
    { name: 'activity', method: 'GET', path: '/v1/admin/activity', summary: 'Platform activity summary', auth: admin, response: { schema: v.ActivitySummary } },
  ],
});
