import { describe, expect, it } from 'vitest';
import { createCognitoAuth } from '../../src/shared/aws/cognito-auth';
import type { GateFlowStore } from '../../src/shared/aws/store';
import { sha256Hex } from '../../src/shared/aws/store';
import { CLIENT, POOL, mintToken, otherKey, testVerifier } from './helpers/jwt';

const devices = new Map([[sha256Hex('dev_good'), { deviceId: 'd1', eventId: 'e1', gateId: 'g1', status: 'active' }], [sha256Hex('dev_revoked'), { deviceId: 'd2', eventId: 'e1', gateId: 'g1', status: 'revoked' }]]);
const store = { findDeviceByTokenHash: async (h: string) => devices.get(h) ?? null } as unknown as GateFlowStore;
const auth = createCognitoAuth({ userPoolId: POOL, clientId: CLIENT, store, verifier: testVerifier() });
const req = (authorization?: string) => ({ headers: { authorization } });

describe('Cognito authentication (real JWT verification against a test JWKS)', () => {
  it('takes userId from sub and roles from cognito:groups, ignoring unknown groups', async () => {
    const p = await auth.authenticate(req(`Bearer ${mintToken({ sub: 'user-123', groups: ['organizer', 'superuser', 'student'] })}`));
    expect(p).toEqual({ kind: 'user', userId: 'user-123', roles: ['organizer', 'student'] });
  });
  it.each([
    ['expired token', () => mintToken({ sub: 'u', expSeconds: -60 })],
    ['token signed with another key', () => mintToken({ sub: 'u' }, otherKey())],
    ['other app client', () => mintToken({ sub: 'u', clientId: 'someone-else' })],
    ['other user pool', () => mintToken({ sub: 'u', pool: 'us-east-1_OTHERPOOL' })],
    ['id token instead of access token', () => mintToken({ sub: 'u', tokenUse: 'id' })],
    ['garbage', () => 'not.a.jwt'],
  ])('rejects %s', async (_n, make) => {
    expect(await auth.authenticate(req(`Bearer ${make()}`))).toBeNull();
  });
  it('rejects missing or non-bearer Authorization headers', async () => {
    expect(await auth.authenticate(req())).toBeNull();
    expect(await auth.authenticate(req('Basic abc'))).toBeNull();
  });
  it('resolves device tokens from the device table, never from the request', async () => {
    expect(await auth.authenticate(req('Bearer dev_good'))).toEqual({ kind: 'device', deviceId: 'd1', eventId: 'e1', gateId: 'g1' });
    expect(await auth.authenticate(req('Bearer dev_revoked'))).toBeNull();
    expect(await auth.authenticate(req('Bearer dev_unknown'))).toBeNull();
  });
});
