// End-to-end check against the deployed API: sign in (Cognito SRP), create event + gate, import one participant,
// enrol a device, scan the ticket twice. Password comes from a hidden prompt and is never stored or logged.
// Usage: API_URL=... USER_POOL_ID=... CLIENT_ID=... KMS_KEY_ID=... ORGANISER_EMAIL=... npx tsx scripts/smoke-gate-flow.ts
// shortcut: the QR token is minted with KMS (same key and payload as the emailed ticket) because the API never returns it
// and the email carries it only as a QR image. Upgrade: decode the emailed QR and pass it in.
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { KMSClient, SignCommand } from '@aws-sdk/client-kms';
import { signTicketToken } from '../src/shared/ticket-token';

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`missing env ${k}`); })();
const API = need('API_URL'), POOL = need('USER_POOL_ID'), CLIENT = need('CLIENT_ID'), KEY = need('KMS_KEY_ID'), EMAIL = need('ORGANISER_EMAIL');
const REGION = POOL.split('_')[0]!;

// ---- hidden password prompt
function askHidden(q: string): Promise<string> {
  return new Promise((resolve) => {
    process.stderr.write(q);
    const stdin = process.stdin;
    stdin.setRawMode?.(true); stdin.resume(); stdin.setEncoding('utf8');
    let s = '';
    const on = (c: string) => {
      for (const ch of c) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') { stdin.setRawMode?.(false); stdin.pause(); stdin.off('data', on); process.stderr.write('\n'); return resolve(s); }
        if (ch === '\u0003') process.exit(130);
        if (ch === '\u007f' || ch === '\b') s = s.slice(0, -1); else s += ch;
      }
    };
    stdin.on('data', on);
  });
}

// ---- Cognito SRP (the client allows only ALLOW_USER_SRP_AUTH)
const N = BigInt('0xFFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3BE39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA051015728E5A8AAAC42DAD33170D04507A33A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6BF12FFA06D98A0864D87602733EC86A64521F2B18177B200CBBE117577A615D6C770988C0BAD946E208E24FA074E5AB3143DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF');
const G = 2n;
const sha = (...b: (Buffer | string)[]) => { const h = createHash('sha256'); b.forEach((x) => h.update(x)); return h.digest(); };
const big = (b: Buffer) => BigInt('0x' + (b.toString('hex') || '0'));
/** Big-endian bytes; a leading 0x00 is added when the top bit is set so the value stays positive (Cognito convention). */
const bytes = (n: bigint) => { let h = n.toString(16); if (h.length % 2) h = '0' + h; if ('89abcdef'.includes(h[0]!)) h = '00' + h; return Buffer.from(h, 'hex'); };
const modPow = (b: bigint, e: bigint, m: bigint) => { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; };
const stamp = () => new Date().toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, (_, d, n, m, y, t) => `${d} ${m} ${+n} ${t} UTC ${y}`);

async function idp(target: string, body: object) {
  const r = await fetch(`https://cognito-idp.${REGION}.amazonaws.com/`, { method: 'POST', headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AWSCognitoIdentityProviderService.${target}` }, body: JSON.stringify(body) });
  const j = await r.json() as Record<string, any>;
  if (!r.ok) throw new Error(`Cognito ${target} ${r.status}: ${j.__type ?? ''} ${j.message ?? ''}`);
  return j;
}

async function signIn(username: string, password: string): Promise<string> {
  const poolName = POOL.split('_')[1]!;
  const a = big(randomBytes(128)) % N, A = modPow(G, a, N);
  const ch = await idp('InitiateAuth', { AuthFlow: 'USER_SRP_AUTH', ClientId: CLIENT, AuthParameters: { USERNAME: username, SRP_A: A.toString(16) } });
  if (ch.ChallengeName !== 'PASSWORD_VERIFIER') throw new Error(`unexpected challenge ${ch.ChallengeName}`);
  const p = ch.ChallengeParameters, userId: string = p.USER_ID_FOR_SRP;
  const B = BigInt('0x' + p.SRP_B), salt = BigInt('0x' + p.SALT);
  if (B % N === 0n) throw new Error('invalid SRP_B');
  const u = big(sha(bytes(A), bytes(B)));
  const x = big(sha(bytes(salt), sha(`${poolName}${userId}:${password}`)));
  const k = big(sha(bytes(N), bytes(G)));
  const S = modPow(((B - k * modPow(G, x, N)) % N + N) % N, a + u * x, N);
  // HKDF-SHA256, 16 bytes: extract(salt=u, ikm=S) then expand("Caldera Derived Key" || 0x01)
  const prk = createHmac('sha256', bytes(u)).update(bytes(S)).digest();
  const key = createHmac('sha256', prk).update(Buffer.concat([Buffer.from('Caldera Derived Key'), Buffer.from([1])])).digest().subarray(0, 16);
  const ts = stamp();
  const sig = createHmac('sha256', key).update(Buffer.concat([Buffer.from(poolName), Buffer.from(userId), Buffer.from(p.SECRET_BLOCK, 'base64'), Buffer.from(ts)])).digest('base64');
  const res = await idp('RespondToAuthChallenge', { ChallengeName: 'PASSWORD_VERIFIER', ClientId: CLIENT, ChallengeResponses: { USERNAME: userId, PASSWORD_CLAIM_SECRET_BLOCK: p.SECRET_BLOCK, PASSWORD_CLAIM_SIGNATURE: sig, TIMESTAMP: ts } });
  if (!res.AuthenticationResult) throw new Error(`sign-in needs a further step (not handled): ${res.ChallengeName}`);
  return res.AuthenticationResult.AccessToken;
}

// ---- API calls: print every real response
async function call(label: string, method: string, path: string, token: string | null, body?: unknown): Promise<any> {
  const r = await fetch(new URL(path, API), { method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  console.log(`\n[${label}] ${method} ${path} -> ${r.status}\n${text.slice(0, 1500)}`);
  if (!r.ok) throw new Error(`${label} failed: HTTP ${r.status}`);
  return JSON.parse(text).data;
}

const password = await askHidden(`Password for ${EMAIL}: `);
const access = await signIn(EMAIL, password);
const claims = JSON.parse(Buffer.from(access.split('.')[1]!, 'base64url').toString());
console.log(`signed in: sub=${claims.sub} groups=${JSON.stringify(claims['cognito:groups'] ?? [])}`);

const ev = await call('create event', 'POST', '/v1/events', access, { title: `Smoke test ${new Date().toISOString()}`, category: 'test' });
const gate = await call('create gate', 'POST', `/v1/events/${ev.id}/gates`, access, { name: 'Main gate' });
await call('import participant', 'POST', `/v1/events/${ev.id}/participants/import`, access, { csv: `email,name\n${EMAIL},Yuvraj Dey\n`, dryRun: false });
const parts = await call('list participants', 'GET', `/v1/events/${ev.id}/participants`, access);
const ticketId: string = (parts.data ?? parts).find((p: any) => p.email === EMAIL.toLowerCase())?.userId;
if (!ticketId) throw new Error('participant not found after import');
const code = await call('enrolment code', 'POST', `/v1/gates/${gate.id}/device-enrollment-codes`, access);
const devicePublicKey = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const dev = await call('enrol device', 'POST', '/v1/scanner-devices/enroll', null, { code: code.code, deviceName: 'smoke-test device', devicePublicKey });

const kms = new KMSClient({ region: REGION });
const qr = await signTicketToken({ v: 1, kid: KEY, tid: ticketId, eid: ev.id, tt: 'general', exp: Math.floor(Date.now() / 1000) + 86_400 },
  async (d) => (await kms.send(new SignCommand({ KeyId: KEY, Message: d, MessageType: 'RAW', SigningAlgorithm: 'ED25519_SHA_512' }))).Signature!);
const scan = () => call('scan', 'POST', '/v1/scans', dev.deviceToken, { scanId: randomUUID(), qrToken: qr, direction: 'entry', method: 'qr_online', scannedAt: new Date().toISOString() });
const first = await scan(), second = await scan();
await call('headcount', 'GET', `/v1/events/${ev.id}/headcount`, access);
const ok = first.result === 'accepted' && second.result !== 'accepted';
console.log(`\nRESULT: scan1=${first.result} scan2=${second.result} -> ${ok ? 'as expected (admitted, then rejected)' : 'NOT as expected'}`);
process.exit(ok ? 0 : 1);
