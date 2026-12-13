import type { ZodType } from 'zod';
import type { Principal, Role } from './types';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * public        - no credentials needed
 * authenticated - any signed-in user
 * device        - scanner device credential (gate-scoped)
 * roles         - signed-in user holding at least one listed role
 */
export type RouteAuth = 'public' | 'authenticated' | 'device' | { roles: readonly Role[] };

export type OwnershipResource = 'event' | 'organizer' | 'gate' | 'registration' | 'ticket' | 'poster_extraction' | 'device' | 'conflict'
  /** Event owner, or a volunteer assigned to that gate / any gate of that event. */
  | 'gate_ops' | 'event_ops';

export interface RouteSpec {
  operationId: string; // "<module>.<name>", globally unique
  method: HttpMethod;
  path: string; // "/v1/events/{eventId}"
  summary: string;
  description?: string;
  auth: RouteAuth;
  /** Caller must own/manage the resource named by a path parameter (admins are exempt where `roles` lists admin). */
  ownership?: { resource: OwnershipResource; param: string };
  query?: ZodType;
  body?: ZodType;
  response: {
    status: 200 | 201 | 202 | 204;
    schema?: ZodType; // the `data` payload; wrapped in the standard envelope
    list?: boolean;
    contentType?: 'application/json' | 'text/csv';
  };
  rateLimit?: { max: number; windowSeconds: number };
}

export interface ModuleDefinition {
  number: number; // 1..11, matches docs/modules
  id: string;
  name: string;
  routes: readonly RouteSpec[];
}

type RouteInput = Omit<RouteSpec, 'operationId' | 'response'> & {
  name: string;
  response?: Partial<RouteSpec['response']>;
};

export function defineModule(def: { number: number; id: string; name: string; routes: RouteInput[] }): ModuleDefinition {
  return {
    number: def.number,
    id: def.id,
    name: def.name,
    routes: def.routes.map(({ name, response, ...r }) => ({
      ...r,
      operationId: `${def.id}.${name}`,
      response: { status: r.method === 'POST' ? 201 : 200, ...response },
    })),
  };
}

export interface HandlerContext {
  principal: Principal | null;
  params: Record<string, string>;
  query: unknown; // already validated against RouteSpec.query
  body: unknown; // already validated against RouteSpec.body
  requestId: string;
}
/** Return value becomes the response `data`. Throw AppError for expected failures. */
export type Handler = (ctx: HandlerContext) => Promise<unknown>;
export type HandlerMap = Readonly<Record<string, Handler>>;

export const pathParamNames = (path: string): string[] => [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
