import { defineModule } from '@cep/shared';
import { analytics as v } from '@cep/validation';

const ownEvent = { resource: 'event', param: 'eventId' } as const;
const dash = (name: string, role: 'student' | 'organizer' | 'volunteer' | 'faculty' | 'admin') => ({
  name: `${name}Dashboard`, method: 'GET' as const, path: `/v1/dashboards/${name}`, summary: `${role[0]!.toUpperCase()}${role.slice(1)} dashboard`,
  auth: { roles: [role] } as const, response: { schema: v.DashboardSchema },
});

export const analyticsModule = defineModule({
  number: 9,
  id: 'analytics',
  name: 'Dashboards & Analytics',
  routes: [
    dash('student', 'student'),
    dash('organizer', 'organizer'),
    dash('volunteer', 'volunteer'),
    dash('faculty', 'faculty'),
    dash('admin', 'admin'),
    { name: 'eventMetric', method: 'GET', path: '/v1/events/{eventId}/analytics/{metric}', summary: 'Event metric: registrations | tickets | attendance | no-shows | gates | scan-conflicts | engagement | assistant', auth: { roles: ['organizer', 'faculty', 'admin'] }, ownership: ownEvent, query: v.MetricQuery, response: { schema: v.MetricSeries } },
    { name: 'createExport', method: 'POST', path: '/v1/analytics/exports', summary: 'Request a CSV report (async)', auth: { roles: ['organizer', 'faculty', 'admin'] }, body: v.CreateExportBody, response: { status: 202, schema: v.ExportSchema } },
    { name: 'getExport', method: 'GET', path: '/v1/analytics/exports/{exportId}', summary: 'Export status and signed download URL', auth: { roles: ['organizer', 'faculty', 'admin'] }, response: { schema: v.ExportSchema } },
  ],
});
