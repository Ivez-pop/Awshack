import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/env', () => ({ env: { userPoolId: 'us-east-1_POOL', clientId: 'client1', apiBaseUrl: '', platformName: '' } }));
vi.mock('../src/auth/srp', () => ({
  srpStart: () => ({ a: 1n, srpA: 'A' }),
  srpRespond: async () => ({ signature: 'sig', timestamp: 'ts' }),
}));
import { AuthError, completeNewPassword, friendlyError, signIn, signUp, updateName } from '../src/auth/cognito';

const jwt = (claims: object) => `h.${btoa(JSON.stringify(claims))}.s`;
let calls: { target: string; body: any }[];
function mockCognito(responses: Record<string, { status?: number; json: object }>) {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init: { headers: Record<string, string>; body: string }) => {
    const target = init.headers['x-amz-target']!.split('.')[1]!;
    calls.push({ target, body: JSON.parse(init.body) });
    const r = responses[target] ?? { json: {} };
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.json };
  }));
}
afterEach(() => vi.unstubAllGlobals());

describe('cognito client', () => {
  beforeEach(() => mockCognito({}));

  it('signs up with name and email attributes and no role information', async () => {
    await signUp('a@college.edu', 'Passw0rd-long-1', 'Ann');
    expect(calls[0]).toEqual({ target: 'SignUp', body: { ClientId: 'client1', Username: 'a@college.edu', Password: 'Passw0rd-long-1', UserAttributes: [{ Name: 'email', Value: 'a@college.edu' }, { Name: 'name', Value: 'Ann' }] } });
  });

  it('maps the pre sign-up rejection to a plain message', async () => {
    mockCognito({ SignUp: { status: 400, json: { __type: 'UserLambdaValidationException', message: 'PreSignUp failed with error Sign-up is limited to college email addresses..' } } });
    await expect(signUp('a@evil.com', 'x', 'A')).rejects.toThrow('Sign-up is limited to college email addresses.');
  });

  it('keeps error codes and hides whether the account exists on sign-in failure', async () => {
    expect(friendlyError('UserNotFoundException', '')).toBe(friendlyError('NotAuthorizedException', ''));
    mockCognito({ InitiateAuth: { status: 400, json: { __type: 'com.amazon#UserNotConfirmedException', message: 'x' } } });
    await expect(signIn('a@college.edu', 'p')).rejects.toMatchObject({ code: 'UserNotConfirmedException' });
    expect(AuthError).toBeTruthy();
  });

  it('returns the new-password challenge, then a session after it is answered', async () => {
    const token = jwt({ sub: 'u1', 'cognito:groups': ['organizer', 'nope'] });
    mockCognito({
      InitiateAuth: { json: { ChallengeName: 'PASSWORD_VERIFIER', ChallengeParameters: { USER_ID_FOR_SRP: 'uid', SECRET_BLOCK: 'sb' } } },
      RespondToAuthChallenge: { json: { ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 'sess' } },
      GetUser: { json: { UserAttributes: [{ Name: 'name', Value: 'Ann' }] } },
    });
    const r = await signIn('a@college.edu', 'temp');
    expect(r).toEqual({ kind: 'new-password', challenge: { session: 'sess', email: 'uid' } });

    mockCognito({
      RespondToAuthChallenge: { json: { AuthenticationResult: { AccessToken: token } } },
      GetUser: { json: { UserAttributes: [{ Name: 'name', Value: 'Ann' }] } },
    });
    const s = await completeNewPassword({ session: 'sess', email: 'uid' }, 'NewPassw0rd-long');
    expect(calls[0]!.body).toMatchObject({ ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 'sess', ChallengeResponses: { USERNAME: 'uid', NEW_PASSWORD: 'NewPassw0rd-long' } });
    expect(s).toMatchObject({ userId: 'u1', roles: ['organizer'], displayName: 'Ann' });
  });

  it('updates only the name attribute', async () => {
    await updateName('tok', 'Bo');
    expect(calls[0]).toEqual({ target: 'UpdateUserAttributes', body: { AccessToken: 'tok', UserAttributes: [{ Name: 'name', Value: 'Bo' }] } });
  });
});
