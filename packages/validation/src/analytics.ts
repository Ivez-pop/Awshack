import { z } from 'zod';
import { EXPORT_STATUSES, EXPORT_TYPES } from '@cep/types';
import { IdSchema, IsoDateTime } from './common';

export const ANALYTICS_METRICS = [
  'registrations', 'tickets', 'attendance', 'no-shows', 'gates', 'scan-conflicts', 'engagement', 'assistant',
] as const;
export const MetricParams = z.object({ eventId: IdSchema, metric: z.enum(ANALYTICS_METRICS) });
export const MetricQuery = z.object({ from: IsoDateTime.optional(), to: IsoDateTime.optional(), granularity: z.enum(['hour', 'day']).default('day') });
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
