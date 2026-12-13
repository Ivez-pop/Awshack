import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodType } from 'zod';
import { AppError, notImplemented, pathParamNames, pathParamSchema } from '../shared';
import type { HandlerMap, ModuleDefinition, RouteSpec } from '../shared';
import type { Principal } from '../shared/types';
import type { AuthProvider, OwnershipResolver } from './auth';

interface Deps {
  auth: AuthProvider;
  ownership?: OwnershipResolver;
  handlers: HandlerMap;
  /** Check handler output against the route's response schema (enabled in tests; a mismatch is a 500). */
  validateResponses?: boolean;
}

const parse = (schema: ZodType | undefined, value: unknown, where: string) => {
  if (!schema) return undefined;
  const r = schema.safeParse(value ?? {});
  if (!r.success) {
    throw new AppError('VALIDATION_FAILED', `Invalid ${where}.`, r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
};

function checkAuth(route: RouteSpec, principal: Principal | null): void {
  const { auth } = route;
  if (auth === 'public') return;
  if (!principal) throw new AppError('UNAUTHENTICATED', 'Authentication required.');
  if (auth === 'device') {
    if (principal.kind !== 'device') throw new AppError('FORBIDDEN', 'Scanner device credentials required.');
    return;
  }
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.');
  if (auth !== 'authenticated' && !principal.roles.some((r) => auth.roles.includes(r))) {
    throw new AppError('FORBIDDEN', 'Your role does not permit this action.');
  }
}

/**
 * Request pipeline, in order: authenticate -> role check -> validate params/query/body -> ownership -> handler.
 * Routes without a registered handler answer 501 so a specified endpoint is never mistaken for a working one.
 */
export function registerModules(app: FastifyInstance, modules: readonly ModuleDefinition[], deps: Deps): void {
  for (const route of modules.flatMap((m) => m.routes)) {
    const paramNames = pathParamNames(route.path);
    app.route({
      method: route.method,
      url: route.path.replace(/\{(\w+)\}/g, ':$1'),
      config: route.rateLimit ? { rateLimit: { max: route.rateLimit.max, timeWindow: route.rateLimit.windowSeconds * 1000 } } : {},
      handler: async (req: FastifyRequest, reply) => {
        const principal = await deps.auth.authenticate(req).catch((): null => null);
        checkAuth(route, principal);

        const params: Record<string, string> = {};
        for (const name of paramNames) {
          const raw = (req.params as Record<string, string>)[name];
          const r = pathParamSchema(name).safeParse(raw);
          if (!r.success) throw new AppError('VALIDATION_FAILED', `Invalid path parameter "${name}".`);
          params[name] = String(r.data);
        }
        const query = parse(route.query, req.query, 'query');
        const body = parse(route.body, req.body, 'body');

        if (route.ownership) {
          if (!deps.ownership) throw notImplemented(`${route.operationId} (ownership resolver)`);
          const adminBypass = principal?.kind === 'user' && principal.roles.includes('admin')
            && typeof route.auth === 'object' && route.auth.roles.includes('admin');
          const id = params[route.ownership.param]!;
          if (!adminBypass && !(await deps.ownership.canManage(principal!, route.ownership.resource, id))) {
            throw new AppError('FORBIDDEN', 'You do not have access to this resource.');
          }
        }

        const handler = deps.handlers[route.operationId];
        if (!handler) throw notImplemented(route.operationId);
        const result = await handler({ principal, params, query, body, requestId: req.id });

        reply.status(route.response.status);
        if (route.response.status === 204) return reply.send();
        if (route.response.contentType === 'text/csv') {
          return reply.type('text/csv; charset=utf-8').header('cache-control', 'no-store').header('content-disposition', 'attachment; filename="export.csv"').send(String(result));
        }
        if (deps.validateResponses && route.response.schema) {
          const items = route.response.list ? (result as { items: unknown[] }).items : [result];
          for (const item of items) route.response.schema.parse(item);
        }
        if (route.response.list) {
          const { items, nextCursor } = result as { items: unknown[]; nextCursor: string | null };
          return reply.send({ data: items, page: { nextCursor } });
        }
        return reply.send({ data: result });
      },
    });
  }
}
