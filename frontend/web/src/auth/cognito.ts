import { ROLES } from '@contracts/shared/types';
import type { Role } from '@contracts/shared/types';
import { env } from '../env';
import { srpRespond, srpStart } from './srp';
import type { SrpChallenge } from './srp';
import type { Session } from './auth-context';

async function idp(target: string, body: object): Promise<Record<string, any>> {
  const region = env.userPoolId.split('_')[0];
  let r: Response;
  try {
    r = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
      method: 'POST', headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AWSCognitoIdentityProviderService.${target}` }, body: JSON.stringify(body),
    });
  } catch { throw new Error('Could not reach the sign-in service.'); }
  const j = (await r.json().catch(() => ({}))) as Record<string, any>;
  if (!r.ok) throw new Error(j.__type === 'NotAuthorizedException' || j.__type === 'UserNotFoundException' ? 'Incorrect email or password.' : `${j.__type ?? 'Error'}: ${j.message ?? r.status}`);
  return j;
}

/** Decodes (does not verify) the access token: the API verifies it; the UI only needs the sub and groups to pick pages. */
export function sessionFromAccessToken(accessToken: string, displayName: string): Session {
  const claims = JSON.parse(atob(accessToken.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { sub: string; 'cognito:groups'?: string[] };
  const roles = (claims['cognito:groups'] ?? []).filter((g): g is Role => (ROLES as readonly string[]).includes(g));
  return { userId: claims.sub, displayName, roles, accessToken };
}

export async function signIn(email: string, password: string): Promise<Session> {
  if (!env.userPoolId || !env.clientId) throw new Error('Sign-in is not configured (VITE_COGNITO_USER_POOL_ID / VITE_COGNITO_CLIENT_ID).');
  const { a, srpA } = srpStart();
  const ch = await idp('InitiateAuth', { AuthFlow: 'USER_SRP_AUTH', ClientId: env.clientId, AuthParameters: { USERNAME: email, SRP_A: srpA } });
  if (ch.ChallengeName !== 'PASSWORD_VERIFIER') throw new Error(`Unexpected sign-in step: ${ch.ChallengeName}`);
  const p = ch.ChallengeParameters as SrpChallenge;
  const { signature, timestamp } = await srpRespond(env.userPoolId, password, a, p);
  const res = await idp('RespondToAuthChallenge', {
    ChallengeName: 'PASSWORD_VERIFIER', ClientId: env.clientId,
    ChallengeResponses: { USERNAME: p.USER_ID_FOR_SRP, PASSWORD_CLAIM_SECRET_BLOCK: p.SECRET_BLOCK, PASSWORD_CLAIM_SIGNATURE: signature, TIMESTAMP: timestamp },
  });
  // shortcut: NEW_PASSWORD_REQUIRED / MFA challenges are not handled; set the password once in the Cognito console. Upgrade when users self-onboard.
  if (!res.AuthenticationResult) throw new Error(`Sign-in needs a further step that this app does not support (${res.ChallengeName}).`);
  return sessionFromAccessToken(res.AuthenticationResult.AccessToken, email);
}
