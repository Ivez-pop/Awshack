// Cognito USER_SRP_AUTH client in WebCrypto (the app client allows only ALLOW_USER_SRP_AUTH). Same algorithm as
// backend/scripts/smoke-gate-flow.ts, which signed in against the deployed pool; srp.test.ts pins the two together.
const N = BigInt('0xFFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3BE39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA051015728E5A8AAAC42DAD33170D04507A33A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6BF12FFA06D98A0864D87602733EC86A64521F2B18177B200CBBE117577A615D6C770988C0BAD946E208E24FA074E5AB3143DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF');
const G = 2n;
const enc = new TextEncoder();

type Bytes = Uint8Array<ArrayBuffer>;
const cat = (...p: Uint8Array[]): Bytes => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const sha = async (...p: (Uint8Array | string)[]) => new Uint8Array(await crypto.subtle.digest('SHA-256', cat(...p.map((x) => (typeof x === 'string' ? enc.encode(x) : x)))));
const hmac = async (key: Bytes, data: Bytes) => {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
};
const fromHex = (h: string): Bytes => Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));
const big = (b: Uint8Array) => BigInt('0x' + (Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('') || '0'));
/** Big-endian bytes; a leading 0x00 is added when the top bit is set so the value stays positive (Cognito convention). */
const bytes = (n: bigint) => { let h = n.toString(16); if (h.length % 2) h = '0' + h; if ('89abcdef'.includes(h[0]!)) h = '00' + h; return fromHex(h); };
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const modPow = (b: bigint, e: bigint, m: bigint) => { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; };

/** "Sun Dec 13 10:00:00 UTC 2026": the exact timestamp format Cognito verifies the signature over. */
export const cognitoTimestamp = (d = new Date()) =>
  d.toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, (_, wd, day, mon, year, t) => `${wd} ${mon} ${+day} ${t} UTC ${year}`);

export interface SrpChallenge { SALT: string; SRP_B: string; SECRET_BLOCK: string; USER_ID_FOR_SRP: string }

export function srpStart(random: Uint8Array = crypto.getRandomValues(new Uint8Array(128))) {
  const a = big(random) % N;
  return { a, srpA: modPow(G, a, N).toString(16) };
}

export async function srpRespond(poolId: string, password: string, a: bigint, c: SrpChallenge, timestamp = cognitoTimestamp()) {
  const poolName = poolId.split('_')[1]!;
  const A = modPow(G, a, N), B = BigInt('0x' + c.SRP_B), salt = BigInt('0x' + c.SALT);
  if (B % N === 0n) throw new Error('Invalid SRP_B from server');
  const u = big(await sha(bytes(A), bytes(B)));
  const x = big(await sha(bytes(salt), await sha(`${poolName}${c.USER_ID_FOR_SRP}:${password}`)));
  const k = big(await sha(bytes(N), bytes(G)));
  const S = modPow(((B - k * modPow(G, x, N)) % N + N) % N, a + u * x, N);
  // HKDF-SHA256, 16 bytes: extract(salt=u, ikm=S) then expand("Caldera Derived Key" || 0x01)
  const prk = await hmac(bytes(u), bytes(S));
  const key = cat((await hmac(prk, cat(enc.encode('Caldera Derived Key'), Uint8Array.of(1)))).subarray(0, 16));
  const secret = Uint8Array.from(atob(c.SECRET_BLOCK), (ch) => ch.charCodeAt(0));
  const sig = await hmac(key, cat(enc.encode(poolName), enc.encode(c.USER_ID_FOR_SRP), secret, enc.encode(timestamp)));
  return { signature: b64(sig), timestamp };
}
