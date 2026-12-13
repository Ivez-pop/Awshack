import { generateKeyPairSync, sign } from 'node:crypto';
import { CognitoJwtVerifier } from 'aws-jwt-verify';

export const POOL = 'us-east-1_TESTPOOL1';
export const CLIENT = 'test-client-id';
const KID = 'test-kid';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** A real aws-jwt-verify verifier whose JWKS is preloaded with a test key: signature, iss, exp, client_id and token_use are genuinely checked. */
export function testVerifier() {
  const v = CognitoJwtVerifier.create({ userPoolId: POOL, tokenUse: 'access', clientId: CLIENT });
  v.cacheJwks({ keys: [{ ...(publicKey.export({ format: 'jwk' }) as object), kid: KID, alg: 'RS256', use: 'sig' }] } as never);
  return v;
}

export function mintToken(claims: { sub: string; groups?: string[]; clientId?: string; tokenUse?: string; expSeconds?: number; pool?: string }, signWith = privateKey): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64u(JSON.stringify({ alg: 'RS256', kid: KID, typ: 'JWT' }));
  const payload = b64u(JSON.stringify({
    sub: claims.sub, iss: `https://cognito-idp.us-east-1.amazonaws.com/${claims.pool ?? POOL}`, client_id: claims.clientId ?? CLIENT,
    token_use: claims.tokenUse ?? 'access', iat: now, exp: now + (claims.expSeconds ?? 3600), 'cognito:groups': claims.groups ?? [],
  }));
  const sig = sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), signWith);
  return `${header}.${payload}.${b64u(sig)}`;
}
export const otherKey = () => generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
