import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cognitoTimestamp, srpRespond, srpStart } from '../src/auth/srp';
import { sessionFromAccessToken } from '../src/auth/cognito';

// Reference: the node:crypto implementation in backend/scripts/smoke-gate-flow.ts (it signed in against the real pool).
const N = BigInt('0xFFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3BE39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA051015728E5A8AAAC42DAD33170D04507A33A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6BF12FFA06D98A0864D87602733EC86A64521F2B18177B200CBBE117577A615D6C770988C0BAD946E208E24FA074E5AB3143DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF');
const sha = (...b: (Buffer | string)[]) => { const h = createHash('sha256'); b.forEach((x) => h.update(x)); return h.digest(); };
const big = (b: Buffer) => BigInt('0x' + (b.toString('hex') || '0'));
const bytes = (n: bigint) => { let h = n.toString(16); if (h.length % 2) h = '0' + h; if ('89abcdef'.includes(h[0]!)) h = '00' + h; return Buffer.from(h, 'hex'); };
const modPow = (b: bigint, e: bigint, m: bigint) => { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; };
function reference(poolName: string, password: string, a: bigint, p: { SALT: string; SRP_B: string; SECRET_BLOCK: string; USER_ID_FOR_SRP: string }, ts: string) {
  const A = modPow(2n, a, N), B = BigInt('0x' + p.SRP_B), salt = BigInt('0x' + p.SALT);
  const u = big(sha(bytes(A), bytes(B)));
  const x = big(sha(bytes(salt), sha(`${poolName}${p.USER_ID_FOR_SRP}:${password}`)));
  const k = big(sha(bytes(N), bytes(2n)));
  const S = modPow(((B - k * modPow(2n, x, N)) % N + N) % N, a + u * x, N);
  const prk = createHmac('sha256', bytes(u)).update(bytes(S)).digest();
  const key = createHmac('sha256', prk).update(Buffer.concat([Buffer.from('Caldera Derived Key'), Buffer.from([1])])).digest().subarray(0, 16);
  return createHmac('sha256', key).update(Buffer.concat([Buffer.from(poolName), Buffer.from(p.USER_ID_FOR_SRP), Buffer.from(p.SECRET_BLOCK, 'base64'), Buffer.from(ts)])).digest('base64');
}

describe('Cognito SRP (browser implementation)', () => {
  it('produces the same signature as the node reference for fixed inputs', async () => {
    const random = Uint8Array.from({ length: 128 }, (_, i) => (i * 37 + 11) % 256);
    const { a, srpA } = srpStart(random);
    expect(srpA).toBe(modPow(2n, a, N).toString(16));
    const challenge = { SALT: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', SRP_B: 'c0ffee'.repeat(100) + '0123', SECRET_BLOCK: Buffer.from('secret-block-bytes').toString('base64'), USER_ID_FOR_SRP: 'user-sub-123' };
    const ts = 'Sun Dec 13 10:00:00 UTC 2026';
    const got = await srpRespond('ap-southeast-2_8ZFnFAp4C', 'Correct-Horse-1', a, challenge, ts);
    expect(got.signature).toBe(reference('8ZFnFAp4C', 'Correct-Horse-1', a, challenge, ts));
  });
  it('changes the signature when the password differs', async () => {
    const { a } = srpStart(new Uint8Array(128).fill(7));
    const c = { SALT: 'abcdef12', SRP_B: 'beef'.repeat(200), SECRET_BLOCK: btoa('x'), USER_ID_FOR_SRP: 'u' };
    const one = await srpRespond('r_pool', 'one', a, c, 't'), two = await srpRespond('r_pool', 'two', a, c, 't');
    expect(one.signature).not.toBe(two.signature);
  });
  it('formats the timestamp as Cognito expects (day not zero-padded)', () => {
    expect(cognitoTimestamp(new Date('2026-12-03T09:05:07Z'))).toBe('Thu Dec 3 09:05:07 UTC 2026');
  });
});

describe('sessionFromAccessToken', () => {
  const token = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  it('keeps only known roles from cognito:groups', () => {
    const s = sessionFromAccessToken(token({ sub: 'abc', 'cognito:groups': ['organizer', 'bogus'] }), 'me@x.edu');
    expect(s).toMatchObject({ userId: 'abc', roles: ['organizer'], displayName: 'me@x.edu' });
  });
  it('gives no roles when the user is in no group', () => {
    expect(sessionFromAccessToken(token({ sub: 'abc' }), 'me').roles).toEqual([]);
  });
});
