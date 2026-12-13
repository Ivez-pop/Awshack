import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { createCognitoAuth } from '../../src/shared/aws/cognito-auth';
import type { GateFlowStore } from '../../src/shared/aws/store';
import { createGateFlowHandlers } from '../../src/modules/gates/gate-flow';
import { EventSchema, ListEventsQuery } from '../../src/modules/events/schemas';
import { GateSchema } from '../../src/modules/gates/schemas';
import { pathParamSchema } from '../../src/shared/params';
import { IdSchema, UserIdSchema } from '../../src/shared/validation';
import { CLIENT, POOL, mintToken, testVerifier } from './helpers/jwt';

// A real Cognito sub from the deployed pool. Its variant nibble is 0, so it is NOT an RFC 4122 UUID and z.uuid() rejects it.
const SUB = '392e2468-f041-7027-01b6-898da6f890ff';
const OTHER = '11111111-1111-4111-8111-111111111111';

describe('Cognito sub is accepted wherever a user id is validated', () => {
  it('documents why: z.uuid() rejects the sub, UserIdSchema accepts it and still rejects junk', () => {
    expect(IdSchema.safeParse(SUB).success).toBe(false);
    expect(UserIdSchema.safeParse(SUB).success).toBe(true);
    expect(UserIdSchema.safeParse(randomUUID()).success).toBe(true);
    for (const bad of ['', 'not-a-uuid', `${SUB}0`, '392e2468-f041-7027-01b6-898da6f890f']) expect(UserIdSchema.safeParse(bad).success).toBe(false);
  });
  it('schemas that carry a user id parse the sub', () => {
    const event = { id: randomUUID(), organizerId: SUB, title: 'T', description: '', category: 'c', status: 'draft', venueName: null, startsAt: null, endsAt: null,
      capacity: null, registrationOpensAt: null, registrationClosesAt: null, posterUrl: null, bannerUrl: null, version: 1 };
    expect(EventSchema.safeParse(event).success).toBe(true);
    expect(ListEventsQuery.safeParse({ organizerId: SUB }).success).toBe(true);
    expect(GateSchema.safeParse({ id: randomUUID(), eventId: randomUUID(), name: 'G', capacity: null, status: 'open', ticketTypeIds: [], volunteerIds: [SUB] }).success).toBe(true);
  });
  it('a {userId} path parameter accepts the sub; other *Id params stay strict', () => {
    expect(pathParamSchema('userId').safeParse(SUB).success).toBe(true);
    expect(pathParamSchema('gateId').safeParse(SUB).success).toBe(false);
  });
});

describe('POST /v1/events with a Cognito sub (validateResponses on)', () => {
  let app: FastifyInstance;
  const created: { ownerSub: string }[] = [];
  beforeAll(async () => {
    // Only what events.create touches; the DynamoDB-backed suite covers the rest.
    const store = {
      createEvent: async (e: { ownerSub: string; title: string; description: string; category: string; venueName: string | null; capacity: number | null }) => {
        created.push(e);
        return { ...e, eventId: randomUUID(), createdAt: new Date().toISOString(), status: 'draft', version: 1 };
      },
      findDeviceByTokenHash: async () => null,
    } as unknown as GateFlowStore;
    app = await buildApp({
      config: loadConfig({ COLLEGE_EMAIL_DOMAINS: 'example.edu', LOG_LEVEL: 'silent', RATE_LIMIT_MAX: '100000' }),
      auth: createCognitoAuth({ userPoolId: POOL, clientId: CLIENT, store, verifier: testVerifier() }),
      validateResponses: true,
      handlers: createGateFlowHandlers({ store, ticketTtlDays: 30, signer: {} as never, mailer: {} as never }),
    });
  });
  afterAll(async () => { await app?.close(); });

  const post = (sub: string, payload: object) => app.inject({
    method: 'POST', url: '/v1/events', headers: { authorization: `Bearer ${mintToken({ sub, groups: ['organizer'] })}` }, payload,
  });

  it('succeeds (no response-validation 500) and organizerId is the token sub', async () => {
    const r = await post(SUB, { title: 'Demo Day', category: 'tech' });
    expect(r.statusCode).toBe(201);
    expect(r.json().data.organizerId).toBe(SUB);
    expect(created.at(-1)?.ownerSub).toBe(SUB);
  });
  it('ignores a client-supplied organizerId', async () => {
    const r = await post(SUB, { title: 'Demo Day', category: 'tech', organizerId: OTHER });
    expect(r.statusCode).toBe(201);
    expect(r.json().data.organizerId).toBe(SUB);
    expect(created.at(-1)?.ownerSub).toBe(SUB);
  });
});
