import { ROLES } from '@contracts/shared/types';
import type { Role } from '@contracts/shared/types';
import { env } from '../env';
import { srpRespond, srpStart } from './srp';
import type { SrpChallenge } from './srp';
import type { Session } from './auth-context';

export class AuthError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

const MESSAGES: Record<string, string> = {
  NotAuthorizedException: 'Incorrect email or password.',
  UserNotFoundException: 'Incorrect email or password.',
  UsernameExistsException: 'An account with this email already exists. Sign in instead.',
  CodeMismatchException: 'That code is not correct.',
  ExpiredCodeException: 'That code has expired. Request a new one.',
  InvalidPasswordException: 'Password must be at least 12 characters with upper case, lower case and a number.',
  LimitExceededException: 'Too many attempts. Wait a few minutes and try again.',
  TooManyRequestsException: 'Too many attempts. Wait a few minutes and try again.',
  UserNotConfirmedException: 'Verify your email first.',
};

/** Pre sign-up rejections arrive as UserLambdaValidationException "PreSignUp failed with error <our message>." */
export function friendlyError(type: string | undefined, message: string | undefined): string {
  if (type === 'UserLambdaValidationException') return /college email/i.test(message ?? '') ? 'Sign-up is limited to college email addresses.' : 'Sign-up was rejected.';
  return (type && MESSAGES[type]) || `${type ?? 'Error'}: ${message ?? 'request failed'}`;
}

async function idp(target: string, body: object): Promise<Record<string, any>> {
  if (!env.userPoolId || !env.clientId) throw new AuthError('NotConfigured', 'Sign-in is not configured (VITE_COGNITO_USER_POOL_ID / VITE_COGNITO_CLIENT_ID).');
  const region = env.userPoolId.split('_')[0];
  let r: Response;
  try {
    r = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
      method: 'POST', headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AWSCognitoIdentityProviderService.${target}` }, body: JSON.stringify(body),
    });
  } catch { throw new AuthError('Network', 'Could not reach the sign-in service.'); }
  const j = (await r.json().catch(() => ({}))) as Record<string, any>;
  if (!r.ok) {
    const type = typeof j.__type === 'string' ? j.__type.split('#').pop() : undefined;
    throw new AuthError(type ?? 'Error', friendlyError(type, j.message));
  }
  return j;
}

/** Decodes (does not verify) the access token: the API verifies it; the UI only needs the sub and groups to pick pages. */
export function sessionFromAccessToken(accessToken: string, displayName: string): Session {
  const claims = JSON.parse(atob(accessToken.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { sub: string; 'cognito:groups'?: string[] };
  const roles = (claims['cognito:groups'] ?? []).filter((g): g is Role => (ROLES as readonly string[]).includes(g));
  return { userId: claims.sub, displayName, roles, accessToken };
}

export type SignInResult =
  | { kind: 'session'; session: Session }
  | { kind: 'new-password'; challenge: { session: string; email: string } };

async function sessionFrom(accessToken: string, email: string): Promise<Session> {
  const name = await getProfile(accessToken).then((p) => p.name).catch(() => '');
  return sessionFromAccessToken(accessToken, name || email);
}

export async function signIn(email: string, password: string): Promise<SignInResult> {
  const { a, srpA } = srpStart();
  const ch = await idp('InitiateAuth', { AuthFlow: 'USER_SRP_AUTH', ClientId: env.clientId, AuthParameters: { USERNAME: email, SRP_A: srpA } });
  if (ch.ChallengeName !== 'PASSWORD_VERIFIER') throw new AuthError('Unsupported', `Unexpected sign-in step: ${ch.ChallengeName}`);
  const p = ch.ChallengeParameters as SrpChallenge;
  const { signature, timestamp } = await srpRespond(env.userPoolId, password, a, p);
  const res = await idp('RespondToAuthChallenge', {
    ChallengeName: 'PASSWORD_VERIFIER', ClientId: env.clientId,
    ChallengeResponses: { USERNAME: p.USER_ID_FOR_SRP, PASSWORD_CLAIM_SECRET_BLOCK: p.SECRET_BLOCK, PASSWORD_CLAIM_SIGNATURE: signature, TIMESTAMP: timestamp },
  });
  if (res.ChallengeName === 'NEW_PASSWORD_REQUIRED') return { kind: 'new-password', challenge: { session: res.Session, email: p.USER_ID_FOR_SRP } };
  // shortcut: MFA is not enabled on the pool, so other challenges are unsupported. Upgrade if MFA is switched on.
  if (!res.AuthenticationResult) throw new AuthError('Unsupported', `Sign-in needs a further step that this app does not support (${res.ChallengeName}).`);
  return { kind: 'session', session: await sessionFrom(res.AuthenticationResult.AccessToken, email) };
}

/** Admin-created users must replace their temporary password on first sign-in. */
export async function completeNewPassword(challenge: { session: string; email: string }, newPassword: string): Promise<Session> {
  const res = await idp('RespondToAuthChallenge', {
    ChallengeName: 'NEW_PASSWORD_REQUIRED', ClientId: env.clientId, Session: challenge.session,
    ChallengeResponses: { USERNAME: challenge.email, NEW_PASSWORD: newPassword },
  });
  if (!res.AuthenticationResult) throw new AuthError('Unsupported', `Unexpected sign-in step: ${res.ChallengeName}`);
  return sessionFrom(res.AuthenticationResult.AccessToken, challenge.email);
}

export const signUp = (email: string, password: string, name: string) => idp('SignUp', {
  ClientId: env.clientId, Username: email, Password: password, UserAttributes: [{ Name: 'email', Value: email }, { Name: 'name', Value: name }],
}).then(() => undefined);
export const confirmSignUp = (email: string, code: string) => idp('ConfirmSignUp', { ClientId: env.clientId, Username: email, ConfirmationCode: code }).then(() => undefined);
export const resendCode = (email: string) => idp('ResendConfirmationCode', { ClientId: env.clientId, Username: email }).then(() => undefined);
export const forgotPassword = (email: string) => idp('ForgotPassword', { ClientId: env.clientId, Username: email }).then(() => undefined);
export const confirmForgotPassword = (email: string, code: string, newPassword: string) =>
  idp('ConfirmForgotPassword', { ClientId: env.clientId, Username: email, ConfirmationCode: code, Password: newPassword }).then(() => undefined);

/** Ends every session of this user; failure is ignored because the local session is dropped regardless. */
export const signOut = (accessToken: string) => idp('GlobalSignOut', { AccessToken: accessToken }).then(() => undefined, () => undefined);

export async function getProfile(accessToken: string): Promise<{ email: string; name: string }> {
  const r = await idp('GetUser', { AccessToken: accessToken });
  const attr = (n: string) => (r.UserAttributes as { Name: string; Value: string }[]).find((a) => a.Name === n)?.Value ?? '';
  return { email: attr('email'), name: attr('name') };
}
export const updateName = (accessToken: string, name: string) =>
  idp('UpdateUserAttributes', { AccessToken: accessToken, UserAttributes: [{ Name: 'name', Value: name }] }).then(() => undefined);
