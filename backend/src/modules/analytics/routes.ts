import type { ZodType } from 'zod';
import { defineModule } from '../../shared';
import * as v from './schemas';

const heavy = { max: 30, windowSeconds: 60 } as const; // aggregate queries: keep one client from hammering the database
const dash = (name: string, role: 'student' | 'organizer' | 'volunteer' | 'faculty' | 'admin', query?: ZodType) => ({
  name: `${name}Dashboard`, method: 'GET' as const, path: `/v1/dashboards/${name}`, summary: `${role[0]!.toUpperCase()}${role.slice(1)} dashboard`,
  auth: { roles: [role] } as const, query, rateLimit: heavy, response: { schema: v.DashboardSchema },
});

export const analyticsModule = defineModule({
  number: 9,
  id: 'analytics',
  name: 'Dashboards & Analytics',
  routes: [
    dash('student', 'student'),
    { name: 'studentHistory', method: 'GET', path: '/v1/dashboards/student/history', summary: 'Own registrations with ticket and attendance status (paged)', auth: { roles: ['student'] }, query: v.StudentHistoryQuery, rateLimit: heavy, response: { schema: v.StudentHistoryItem, list: true } },
    dash('organizer', 'organizer', v.DashboardQuery),
    dash('volunteer', 'volunteer'),
    dash('faculty', 'faculty', v.DashboardQuery),
    dash('admin', 'admin', v.AdminDashboardQuery),
    { name: 'eventMetric', method: 'GET', path: '/v1/events/{eventId}/analytics/{metric}', summary: 'Event metric: registrations | tickets | attendance | no-shows | gates | scan-conflicts | engagement | assistant', auth: { roles: ['organizer', 'faculty', 'admin'] }, query: v.MetricQuery, rateLimit: heavy, response: { schema: v.MetricSeries } },
    { name: 'gateReport', method: 'GET', path: '/v1/events/{eventId}/reports/gates', summary: 'Gate-wise entries, scan outcomes, offline sync statistics and entry trend', auth: { roles: ['organizer', 'faculty', 'admin'] }, query: v.GateReportQuery, rateLimit: heavy, response: { schema: v.GateReport } },
    { name: 'participantReport', method: 'GET', path: '/v1/events/{eventId}/reports/participants', summary: 'Participant attendance summaries (name and enrolment number only; filter status=no_show for the no-show report)', auth: { roles: ['organizer', 'faculty', 'admin'] }, query: v.ParticipantsQuery, rateLimit: heavy, response: { schema: v.ParticipantItem, list: true } },
    { name: 'attendanceCsv', method: 'GET', path: '/v1/events/{eventId}/reports/attendance.csv', summary: 'Attendance report as CSV', auth: { roles: ['organizer', 'faculty', 'admin'] }, query: v.AttendanceCsvQuery, rateLimit: { max: 10, windowSeconds: 60 }, response: { contentType: 'text/csv' } },
    { name: 'scanConflicts', method: 'GET', path: '/v1/analytics/scan-conflicts', summary: 'Scan conflicts for the caller\'s events (all events for admins), filterable by event, gate, status, kind and date', auth: { roles: ['organizer', 'admin'] }, query: v.ConflictQuery, rateLimit: heavy, response: { schema: v.ConflictItem, list: true } },
    { name: 'organizerFollowers', method: 'GET', path: '/v1/organizers/{organizerId}/analytics/followers', summary: 'Followers, follower growth and organizer event performance', auth: { roles: ['organizer', 'admin'] }, query: v.FollowerQuery, rateLimit: heavy, response: { schema: v.FollowerStats } },
    { name: 'assistantStats', method: 'GET', path: '/v1/analytics/assistant', summary: 'Chatbot conversations, questions, trends, frequent and unanswered questions', auth: { roles: ['organizer', 'admin'] }, query: v.AssistantQuery, rateLimit: heavy, response: { schema: v.AssistantStats } },
    { name: 'unansweredQuestions', method: 'GET', path: '/v1/analytics/assistant/unanswered', summary: 'Questions the assistant could not answer, with review status (no asker identity)', auth: { roles: ['organizer', 'admin'] }, query: v.UnansweredQuery, rateLimit: heavy, response: { schema: v.UnansweredItem, list: true } },
    { name: 'createExport', method: 'POST', path: '/v1/analytics/exports', summary: 'Request a CSV report (async)', auth: { roles: ['organizer', 'faculty', 'admin'] }, body: v.CreateExportBody, response: { status: 202, schema: v.ExportSchema } },
    { name: 'getExport', method: 'GET', path: '/v1/analytics/exports/{exportId}', summary: 'Export status and signed download URL', auth: { roles: ['organizer', 'faculty', 'admin'] }, response: { schema: v.ExportSchema } },
  ],
});
