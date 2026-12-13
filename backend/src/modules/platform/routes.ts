import { defineModule } from '../../shared';
import * as v from './schemas';

/**
 * Module 11 — Security, Infrastructure & Operations.
 * Most of this module is cross-cutting code in middleware/ (errors, rate limiting, auth guard, logging)
 * and infrastructure/ (KMS, secrets, backups). Only the operational endpoints are HTTP routes.
 * Audit logging itself is a repository in modules/administration (AuditLog).
 */
export const platformModule = defineModule({
  number: 11,
  id: 'platform',
  name: 'Security, Infrastructure & Operations',
  routes: [
    { name: 'health', method: 'GET', path: '/health', summary: 'Liveness: the process is up', auth: 'public', response: { schema: v.HealthSchema } },
    { name: 'ready', method: 'GET', path: '/ready', summary: 'Readiness: dependencies reachable', auth: 'public', response: { schema: v.ReadinessSchema } },
  ],
});
