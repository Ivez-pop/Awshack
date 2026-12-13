import type { HandlerMap } from '../shared';
import type { ReadinessCheck } from '../middleware/auth';

/** Operational endpoints (Module 11). These are the only implemented handlers in the skeleton. */
export function platformHandlers(checks: readonly ReadinessCheck[]): HandlerMap {
  return {
    'platform.health': async () => ({ status: 'ok', time: new Date().toISOString() }),
    'platform.ready': async () => {
      const results = await Promise.all(checks.map(async (c) => {
        try { await c.run(); return { name: c.name, ok: true }; } catch { return { name: c.name, ok: false, detail: 'check failed' }; }
      }));
      return { status: results.every((r) => r.ok) ? 'ok' : 'degraded', checks: results };
    },
  };
}

/**
 * Business-module handlers go here, keyed by operationId (e.g. 'auth.register').
 * Empty by design: this repository is a skeleton and the business logic is not implemented.
 */
export const domainHandlers: HandlerMap = {};
