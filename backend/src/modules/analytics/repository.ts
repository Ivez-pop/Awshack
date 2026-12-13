import type * as analytics from './schemas';
import type { z } from 'zod';

/** Time window for trend queries. Buckets are cut in `timezone` (an IANA name). */
export interface RangeArgs { from?: Date; to?: Date; timezone: string; granularity: 'hour' | 'day' }

/**
 * Read models only. Analytics never writes to operational tables; it reads rollups
 * (analytics_event_daily) and, for live numbers, the operational tables through read-only views.
 */
export interface AnalyticsRepository {
  series(eventId: string, metric: (typeof analytics.ANALYTICS_METRICS)[number], range: { from?: Date; to?: Date; granularity: 'hour' | 'day'; timezone?: string }): Promise<z.infer<typeof analytics.MetricSeries>>;
  recordEngagement(input: { eventId: string; userId?: string; kind: string; props?: Record<string, unknown> }): Promise<void>;
}

export interface ExportRepository {
  create(input: { requestedBy: string; type: string; params: unknown }): Promise<{ id: string }>;
  complete(id: string, s3Key: string): Promise<void>;
  fail(id: string, error: string): Promise<void>;
}
