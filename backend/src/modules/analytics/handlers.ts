import type { HandlerMap } from '../../shared';
import type { AnalyticsService } from './service';
import type * as s from './schemas';
import type { z } from 'zod';

type Q<T extends z.ZodType> = z.infer<T>;

/** Operations this module implements. Everything else in the module (volunteer dashboard, async exports) still answers 501. */
export const ANALYTICS_OPERATION_IDS = [
  'analytics.studentDashboard', 'analytics.studentHistory', 'analytics.organizerDashboard', 'analytics.facultyDashboard', 'analytics.adminDashboard',
  'analytics.eventMetric', 'analytics.gateReport', 'analytics.participantReport', 'analytics.attendanceCsv', 'analytics.scanConflicts',
  'analytics.organizerFollowers', 'analytics.assistantStats', 'analytics.unansweredQuestions',
] as const;

const page = <T>(p: { items: T[]; nextCursor: string | null }) => p;

export function createAnalyticsHandlers(svc: AnalyticsService): HandlerMap {
  return {
    'analytics.studentDashboard': ({ principal }) => svc.studentDashboard(principal),
    'analytics.studentHistory': async ({ principal, query }) => page(await svc.studentHistory(principal, query as Q<typeof s.StudentHistoryQuery>)),
    'analytics.organizerDashboard': ({ principal, query }) => svc.organizerDashboard(principal, query as Q<typeof s.DashboardQuery>),
    'analytics.facultyDashboard': ({ principal, query }) => svc.facultyDashboard(principal, query as Q<typeof s.DashboardQuery>),
    'analytics.adminDashboard': ({ principal, query }) => svc.adminDashboard(principal, query as Q<typeof s.AdminDashboardQuery>),
    'analytics.eventMetric': ({ principal, params, query }) => svc.eventMetric(principal, params.eventId!, params.metric as (typeof s.ANALYTICS_METRICS)[number], query as Q<typeof s.MetricQuery>),
    'analytics.gateReport': ({ principal, params, query }) => svc.gateReport(principal, params.eventId!, query as Q<typeof s.GateReportQuery>),
    'analytics.participantReport': async ({ principal, params, query }) => page(await svc.participants(principal, params.eventId!, query as Q<typeof s.ParticipantsQuery>)),
    'analytics.attendanceCsv': ({ principal, params, query }) => svc.attendanceCsv(principal, params.eventId!, query as Q<typeof s.AttendanceCsvQuery>),
    'analytics.scanConflicts': async ({ principal, query }) => page(await svc.conflicts(principal, query as Q<typeof s.ConflictQuery>)),
    'analytics.organizerFollowers': ({ principal, params, query }) => svc.followerStats(principal, params.organizerId!, query as Q<typeof s.FollowerQuery>),
    'analytics.assistantStats': ({ principal, query }) => svc.assistantStats(principal, query as Q<typeof s.AssistantQuery>),
    'analytics.unansweredQuestions': async ({ principal, query }) => page(await svc.unanswered(principal, query as Q<typeof s.UnansweredQuery>)),
  };
}
