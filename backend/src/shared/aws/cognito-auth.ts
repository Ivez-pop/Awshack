import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { ROLES } from '../types';
import type { Principal, Role } from '../types';
import type { AuthProvider, AuthRequest } from '../../middleware/auth';
import type { GateFlowStore } from './store';
import { sha256Hex } from './store';

export const DEVICE_TOKEN_PREFIX = 'dev_';

const bearer = (req: AuthRequest): string | null => {
  const h = req.headers.authorization;
  const v = Array.isArray(h) ? h[0] : h;
  const m = v && /^Bearer ([A-Za-z0-9._~+/=-]+)$/.exec(v);
  return m ? m[1]! : null;
};

/**
 * Principal comes only from verified credentials:
 *  - `dev_…` tokens: looked up (hashed) in the device table; event and gate come from that record.
 *  - otherwise a Cognito ACCESS token: signature, issuer, expiry, client id and token_use are verified;
 *    a suspended user (suspension record in the table) is refused even with a valid token.
 *    userId = `sub`, roles = `cognito:groups` filtered to known roles. Nothing is read from request bodies or custom headers.
 */
export function createCognitoAuth(opts: { userPoolId: string; clientId: string; store: GateFlowStore; verifier?: Pick<ReturnType<typeof CognitoJwtVerifier.create>, 'verify'>; suspensions?: { isSuspended(userId: string, nowIso: string): Promise<boolean> } }): AuthProvider {
  const verifier = opts.verifier ?? CognitoJwtVerifier.create({ userPoolId: opts.userPoolId, tokenUse: 'access', clientId: opts.clientId });
  return {
    async authenticate(req): Promise<Principal | null> {
      const token = bearer(req);
      if (!token) return null;
      if (token.startsWith(DEVICE_TOKEN_PREFIX)) {
        const d = await opts.store.findDeviceByTokenHash(sha256Hex(token));
        return d && d.status === 'active' ? { kind: 'device', deviceId: d.deviceId, eventId: d.eventId, gateId: d.gateId } : null;
      }
      try {
        const claims = await verifier.verify(token);
        if (await opts.suspensions?.isSuspended(claims.sub, new Date().toISOString())) return null; // checked per request: a still-valid token stops working at once; a store error also lands in the catch (fail closed)
        const groups = (claims['cognito:groups'] as string[] | undefined) ?? [];
        const roles = groups.filter((g): g is Role => (ROLES as readonly string[]).includes(g));
        return { kind: 'user', userId: claims.sub, roles };
      } catch {
        return null; // expired, forged, wrong pool/client: treated as unauthenticated
      }
    },
  };
}
