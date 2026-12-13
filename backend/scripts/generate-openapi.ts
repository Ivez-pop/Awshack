// Generates docs/api/openapi/<module>.json (one per module) and openapi.json (all modules) from the route specs.
// Run: npm run openapi. tests/contract/openapi.test.ts fails when the committed files are stale.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { ModuleDefinition, RouteSpec } from '../src/shared';
import { pathParamNames, pathParamSchema } from '../src/shared';
import { ErrorCodes } from '../src/shared/validation';
import { domainHandlers, platformHandlers } from '../src/modules/handlers';
import { GATE_FLOW_OPERATION_IDS } from '../src/modules/gates/gate-flow';
import { REGISTRATION_OPERATION_IDS } from '../src/modules/ticketing/registration-flow';
import { ADMIN_OPERATION_IDS } from '../src/modules/administration/admin-flow';
import { ANALYTICS_OPERATION_IDS } from '../src/modules/analytics';
import { EVENTS_OPERATION_IDS } from '../src/modules/events/events-flow';
import { AUTH_OPERATION_IDS } from '../src/modules/auth/auth-flow';
import { ORGANIZER_OPERATION_IDS } from '../src/modules/organizers';
import { NOTIFICATIONS_OPERATION_IDS } from '../src/modules/notifications/notifications-flow';
import { POSTER_OPERATION_IDS } from '../src/modules/poster-ai/poster-flow';
import { ASSISTANT_OPERATION_IDS } from '../src/modules/event-assistant/assistant-flow';
import { DDB_ANALYTICS_OPERATION_IDS } from '../src/modules/analytics/ddb-flow';
import { modules } from '../src/modules';

const implemented = new Set([...Object.keys({ ...domainHandlers, ...platformHandlers([]) }), ...GATE_FLOW_OPERATION_IDS, ...REGISTRATION_OPERATION_IDS, ...ADMIN_OPERATION_IDS, ...ANALYTICS_OPERATION_IDS, ...EVENTS_OPERATION_IDS, ...AUTH_OPERATION_IDS, ...ORGANIZER_OPERATION_IDS, ...NOTIFICATIONS_OPERATION_IDS, ...POSTER_OPERATION_IDS, ...ASSISTANT_OPERATION_IDS, ...DDB_ANALYTICS_OPERATION_IDS]);

const schemaOf = (s: z.ZodType, io: 'input' | 'output') => {
  const { $schema: _omit, ...json } = z.toJSONSchema(s, { io, unrepresentable: 'any' }) as Record<string, unknown>;
  return json;
};

const errorRef = (description: string) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } } });

function operation(m: ModuleDefinition, r: RouteSpec) {
  const params = pathParamNames(r.path).map((name) => ({ name, in: 'path', required: true, schema: schemaOf(pathParamSchema(name), 'input') }));
  const queryShape = r.query && 'shape' in r.query ? (r.query as z.ZodObject).shape : {};
  const query = Object.entries(queryShape).map(([name, s]) => ({
    name, in: 'query', required: !(s as z.ZodType).safeParse(undefined).success, schema: schemaOf(s as z.ZodType, 'output'),
  }));

  const dataSchema = r.response.schema ? schemaOf(r.response.schema, 'output') : {};
  const ok = r.response.contentType === 'text/csv'
    ? { description: 'CSV file', content: { 'text/csv': { schema: { type: 'string' } } } }
    : r.response.status === 204
      ? { description: 'No content' }
      : {
        description: 'Success',
        content: { 'application/json': { schema: r.response.list
          ? { type: 'object', required: ['data', 'page'], properties: { data: { type: 'array', items: dataSchema }, page: { $ref: '#/components/schemas/PageInfo' } } }
          : { type: 'object', required: ['data'], properties: { data: dataSchema } } } },
      };

  const responses: Record<string, unknown> = { [r.response.status]: ok };
  if (r.body || r.query || params.length) responses['400'] = errorRef('VALIDATION_FAILED');
  if (r.auth !== 'public') responses['401'] = errorRef('UNAUTHENTICATED');
  if (r.auth !== 'public' && r.auth !== 'authenticated' || r.ownership) responses['403'] = errorRef('FORBIDDEN');
  responses['429'] = errorRef('RATE_LIMITED');
  responses['500'] = errorRef('INTERNAL');
  if (!implemented.has(r.operationId)) responses['501'] = errorRef('NOT_IMPLEMENTED: specified, not implemented yet');

  const authText = r.auth === 'public' ? 'public' : r.auth === 'authenticated' ? 'any signed-in user' : r.auth === 'device' ? 'scanner device credential' : `roles: ${r.auth.roles.join(', ')}`;
  return {
    operationId: r.operationId,
    tags: [`${String(m.number).padStart(2, '0')} ${m.name}`],
    summary: r.summary,
    description: [r.description, `Authorization: ${authText}.`, r.ownership ? `Ownership: caller must manage ${r.ownership.resource} \`{${r.ownership.param}}\` (admins exempt where listed).` : ''].filter(Boolean).join('\n\n'),
    security: r.auth === 'public' ? [] : [{ [r.auth === 'device' ? 'deviceToken' : 'userBearer']: [] }],
    parameters: [...params, ...query],
    ...(r.body ? { requestBody: { required: true, content: { 'application/json': { schema: schemaOf(r.body, 'input') } } } } : {}),
    responses,
    'x-implementation-status': implemented.has(r.operationId) ? 'implemented' : 'specified',
    ...(r.rateLimit ? { 'x-rate-limit': { max: r.rateLimit.max, windowSeconds: r.rateLimit.windowSeconds } } : {}),
  };
}

function document(mods: readonly ModuleDefinition[], title: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const m of mods) for (const r of m.routes) (paths[r.path] ??= {})[r.method.toLowerCase()] = operation(m, r);
  return {
    openapi: '3.1.0',
    info: { title, version: '0.0.0', description: 'Generated from route specifications by scripts/generate-openapi.ts. Do not edit by hand. Operations marked x-implementation-status: specified return 501 until implemented.' },
    paths,
    components: {
      securitySchemes: {
        userBearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        deviceToken: { type: 'http', scheme: 'bearer', description: 'Opaque scanner device token issued at enrolment.' },
      },
      schemas: {
        PageInfo: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } },
        ErrorBody: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message', 'requestId'], properties: { code: { enum: [...ErrorCodes] }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } } } } },
      },
    },
  };
}

export const generate = () => ({
  all: document(modules, 'Campus Events Platform API'),
  perModule: modules.map((m) => ({ file: `${String(m.number).padStart(2, '0')}-${m.id}.json`, doc: document([m], `${m.name} (Module ${String(m.number).padStart(2, '0')})`) })),
});

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = join(import.meta.dirname, '../../docs/api/openapi');
  mkdirSync(out, { recursive: true });
  const { all, perModule } = generate();
  writeFileSync(join(out, 'openapi.json'), JSON.stringify(all, null, 2) + '\n');
  for (const { file, doc } of perModule) writeFileSync(join(out, file), JSON.stringify(doc, null, 2) + '\n');
  console.log(`wrote ${perModule.length + 1} files to docs/api/openapi`);
}
