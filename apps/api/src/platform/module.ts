import { defineModule } from '@cep/shared';
import { platform as v } from '@cep/validation';

/**
 * Module 11 — Security, Infrastructure & Operations.
 * Most of this module is cross-cutting code in this folder (errors, rate limiting, auth guard, logging)
 * and infrastructure/ (KMS, secrets, backups). Only the operational endpoints are HTTP routes.
 * Audit logging itself is a repository in services/administration (AuditLog).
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
