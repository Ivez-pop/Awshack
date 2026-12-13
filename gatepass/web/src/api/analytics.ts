import { DashboardSchema, GateReport } from '@contracts/modules/analytics/schemas';
import type { ApiClient } from './client';

export type DashboardRole = 'student' | 'organizer' | 'volunteer' | 'faculty' | 'admin';

/** Role dashboards and per-event reports (Module 9). */
export const analyticsApi = (api: ApiClient) => ({
  dashboard: (role: DashboardRole, signal?: AbortSignal) =>
    api.request('GET', `/v1/dashboards/${role}`, { query: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, schema: DashboardSchema, signal }),
  gateReport: (eventId: string, signal?: AbortSignal) =>
    api.request('GET', `/v1/events/${eventId}/reports/gates`, { query: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, schema: GateReport, signal }),
  attendanceCsv: (eventId: string, status?: string) => api.requestText(`/v1/events/${eventId}/reports/attendance.csv${status ? `?status=${status}` : ''}`),
});
