import { z } from 'zod';
import { ROLES } from '@cep/types';
import { analytics } from '@cep/validation';

/** Path parameter conventions: `role` and `metric` are enums, names ending in `Id` are UUIDs, anything else is a non-empty string. */
export function pathParamSchema(name: string) {
  if (name === 'role') return z.enum(ROLES);
  if (name === 'metric') return z.enum(analytics.ANALYTICS_METRICS);
  if (name.endsWith('Id')) return z.uuid();
  return z.string().min(1).max(200);
}
