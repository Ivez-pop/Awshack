import { z } from 'zod';
import { IsoDateTime } from '../../shared/validation';

export const HealthSchema = z.object({ status: z.literal('ok'), time: IsoDateTime });
export const ReadinessSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.array(z.object({ name: z.string(), ok: z.boolean(), detail: z.string().optional() })),
});
