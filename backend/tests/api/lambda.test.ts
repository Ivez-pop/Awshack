import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';

// Exercises the real Lambda handler with API Gateway HTTP API (payload v2) events; no AWS calls are made.
const evt = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): APIGatewayProxyEventV2 => ({
  version: '2.0', routeKey: '$default', rawPath: path, rawQueryString: '',
  headers: { 'content-type': 'application/json', ...headers },
  requestContext: {
    accountId: '123456789012', apiId: 'api', domainName: 'x.test', domainPrefix: 'x', requestId: 'r', routeKey: '$default', stage: '$default',
    time: '', timeEpoch: 0, http: { method, path, protocol: 'HTTP/1.1', sourceIp: '203.0.113.9', userAgent: 'test' },
  },
  body: body === undefined ? undefined : JSON.stringify(body), isBase64Encoded: false,
});
const ctx = {} as Context;

describe('lambda handler', () => {
  let handler: typeof import('../../src/lambda').handler;
  beforeAll(async () => {
    vi.stubEnv('COLLEGE_EMAIL_DOMAINS', 'example.edu');
    vi.stubEnv('LOG_LEVEL', 'silent');
    ({ handler } = await import('../../src/lambda'));
  });

  it('serves /health through API Gateway v2 events', async () => {
    const r = (await handler(evt('GET', '/health'), ctx)) as { statusCode: number; body: string };
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body).data.status).toBe('ok');
  });
  it('keeps the error envelope and 501 for specified endpoints', async () => {
    const r = (await handler(evt('POST', '/v1/auth/login', { email: 'a@example.edu', password: 'x' }), ctx)) as { statusCode: number; body: string };
    expect(r.statusCode).toBe(501);
    expect(JSON.parse(r.body).error.code).toBe('NOT_IMPLEMENTED');
  });
  it('answers 401 without credentials', async () => {
    const r = (await handler(evt('GET', '/v1/users/me'), ctx)) as { statusCode: number };
    expect(r.statusCode).toBe(401);
  });
});
