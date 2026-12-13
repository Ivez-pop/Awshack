import { z } from 'zod';
import { ANALYTICS_METRICS, ROLES } from './types';

/** Path parameter conventions: `role` and `metric` are enums, names ending in `Id` are UUIDs, anything else is a non-empty string. */
export function pathParamSchema(name: string) {
  if (name === 'role') return z.enum(ROLES);
  if (name === 'metric') return z.enum(ANALYTICS_METRICS);
  if (name === 'userId' || name === 'organizerId') return z.guid(); // Cognito sub (an organizer is its owner's sub in this deployment), not an RFC 4122 UUID
  if (name.endsWith('Id')) return z.uuid();
  return z.string().min(1).max(200);
}
