import { describe, expect, it } from 'vitest';
import { createApiClient } from '../src/api/client';
import { organizersApi } from '../src/api/organizers';

const ID = '11111111-1111-4111-8111-111111111111';
const UP = '22222222-2222-4222-8222-222222222222';
const org = { id: ID, slug: 'robotics', name: 'Robotics', description: '', logoUrl: null, verificationStatus: 'unverified', followerCount: 0 };
const json = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status, headers: { 'content-type': 'application/json' } });

function setup() {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  const api = createApiClient({
    baseUrl: 'http://api.test', getToken: () => 't',
    fetch: (async (url: URL, init: RequestInit) => {
      calls.push({ method: init.method!, url: new URL(url).pathname, body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (init.method === 'POST') return json({ uploadId: UP, url: 'https://s3.test/put', method: 'PUT', headers: { 'content-type': 'image/png' }, expiresAt: '2026-01-01T00:00:00.000Z' }, 201);
      return json({ ...org, logoUrl: 'https://s3.test/get' });
    }) as typeof fetch,
  });
  return { calls, orgs: organizersApi(api) };
}
const png = (size: number, type = 'image/png') => new File([new Uint8Array(size)], 'logo', { type });

describe('organizers api', () => {
  it('uploads a logo: signed URL, PUT of the file to S3, then attaches it by uploadId', async () => {
    const { calls, orgs } = setup();
    const puts: { url: string; init: RequestInit }[] = [];
    const out = await orgs.uploadLogo(ID, png(10), (async (url: string, init: RequestInit) => { puts.push({ url, init }); return new Response(null, { status: 200 }); }) as unknown as typeof fetch);
    expect(calls[0]).toMatchObject({ method: 'POST', url: `/v1/organizers/${ID}/logo-upload-url`, body: { contentType: 'image/png', sizeBytes: 10 } });
    expect(puts[0]).toMatchObject({ url: 'https://s3.test/put', init: { method: 'PUT', headers: { 'content-type': 'image/png' } } });
    expect(calls[1]).toMatchObject({ method: 'PATCH', url: `/v1/organizers/${ID}`, body: { logoUploadId: UP } });
    expect(out.logoUrl).toBe('https://s3.test/get');
  });
  it('rejects a wrong type or oversize file before any request', async () => {
    const { calls, orgs } = setup();
    await expect(orgs.uploadLogo(ID, png(10, 'image/gif'))).rejects.toThrow();
    await expect(orgs.uploadLogo(ID, png(2_000_001))).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
  it('does not attach the logo when the S3 upload fails', async () => {
    const { calls, orgs } = setup();
    await expect(orgs.uploadLogo(ID, png(10), (async () => new Response(null, { status: 403 })) as unknown as typeof fetch)).rejects.toThrow('403');
    expect(calls.map((c) => c.method)).toEqual(['POST']);
  });
});
