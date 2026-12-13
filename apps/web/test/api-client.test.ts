import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiError, createApiClient } from '../src/api/client';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function client(respond: (req: { url: string; init: RequestInit }) => Response | Promise<Response>, token: string | null = null) {
  const calls: { url: string; init: RequestInit }[] = [];
  const c = createApiClient({
    baseUrl: 'http://api.test', getToken: () => token,
    fetch: (async (url: URL, init: RequestInit) => { calls.push({ url: String(url), init }); return respond({ url: String(url), init }); }) as typeof fetch,
  });
  return { c, calls };
}

describe('api client', () => {
  it('unwraps the data envelope, validates it, and sends bearer token + query', async () => {
    const { c, calls } = client(() => json(200, { data: { n: 1 } }), 'tok');
    const out = await c.request('GET', '/v1/x', { query: { limit: 5, skip: undefined }, schema: z.object({ n: z.number() }) });
    expect(out).toEqual({ n: 1 });
    expect(calls[0]!.url).toBe('http://api.test/v1/x?limit=5');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });
  it('turns the error envelope into an ApiError (and flags 501)', async () => {
    const { c } = client(() => json(501, { error: { code: 'NOT_IMPLEMENTED', message: 'nope', requestId: 'r1' } }));
    const err = await c.request('GET', '/v1/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 501, code: 'NOT_IMPLEMENTED', requestId: 'r1', notImplemented: true });
  });
  it('fails loudly when the response does not match the contract', async () => {
    const { c } = client(() => json(200, { data: { n: 'one' } }));
    await expect(c.request('GET', '/v1/x', { schema: z.object({ n: z.number() }) })).rejects.toThrow();
  });
  it('maps network failures to a NETWORK error', async () => {
    const { c } = client(() => { throw new TypeError('fetch failed'); });
    await expect(c.request('GET', '/v1/x')).rejects.toMatchObject({ code: 'NETWORK', status: 0 });
  });
});
