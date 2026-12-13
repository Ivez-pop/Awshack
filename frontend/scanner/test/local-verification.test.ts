import { describe, expect, it } from 'vitest';
import { importEd25519PublicKey, signTicketToken } from '@contracts/shared/ticket-token';
import { verifyLocally } from '../src/lib/local-verification';

const NOW = 1_800_000_000;

async function setup() {
  const kp = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as unknown as { publicKey: CryptoKey; privateKey: CryptoKey };
  const sign = async (d: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.sign('Ed25519', kp.privateKey, d));
  const key = await importEd25519PublicKey(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
  const token = (over: Partial<{ exp: number; eid: string; kid: string }> = {}) =>
    signTicketToken({ v: 1, kid: 'k1', tid: 't', eid: 'e1', tt: 'tt', exp: NOW + 60, ...over }, sign);
  return { keys: { k1: key }, token };
}

describe('offline verification on the scanner', () => {
  it('accepts a valid ticket for this event', async () => {
    const { keys, token } = await setup();
    expect((await verifyLocally(await token(), { keys, eventId: 'e1', nowSeconds: NOW })).result).toBe('accepted');
  });
  it('maps expiry, other-event and forged tokens to scan results', async () => {
    const { keys, token } = await setup();
    const ctx = { keys, eventId: 'e1', nowSeconds: NOW };
    expect((await verifyLocally(await token({ exp: NOW - 1 }), ctx)).result).toBe('expired');
    expect((await verifyLocally(await token({ eid: 'e2' }), ctx)).result).toBe('wrong_event');
    expect((await verifyLocally(await token({ kid: 'unknown' }), ctx)).result).toBe('invalid_signature');
    expect((await verifyLocally('garbage', ctx)).result).toBe('invalid_signature');
  });
});
