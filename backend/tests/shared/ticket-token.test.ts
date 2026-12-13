import { beforeAll, describe, expect, it } from 'vitest';
import { importEd25519PublicKey, signTicketToken, verifyTicketToken } from '../../src/shared/ticket-token';
import type { CryptoKey, TicketTokenPayload } from '../../src/shared/ticket-token';

const NOW = 1_800_000_000;
const payload: TicketTokenPayload = { v: 1, kid: 'k1', tid: 'ticket-1', eid: 'event-1', tt: 'type-1', exp: NOW + 3600 };

async function makeKey() {
  const kp = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as unknown as { publicKey: CryptoKey; privateKey: CryptoKey };
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  return {
    sign: async (d: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.sign('Ed25519', kp.privateKey, d)),
    publicKey: await importEd25519PublicKey(raw),
  };
}

describe('ticket token', () => {
  let a: Awaited<ReturnType<typeof makeKey>>;
  let b: Awaited<ReturnType<typeof makeKey>>;
  let token = '';
  beforeAll(async () => {
    a = await makeKey();
    b = await makeKey();
    token = await signTicketToken(payload, a.sign);
  });
  const opts = () => ({ keys: { k1: a.publicKey }, nowSeconds: NOW });

  it('verifies a freshly signed token and returns its payload', async () => {
    expect(await verifyTicketToken(token, opts())).toEqual({ ok: true, payload });
  });
  it('rejects a token whose payload was altered (e.g. swapped ticket id)', async () => {
    const [, sig] = token.split('.');
    const forged = btoa(JSON.stringify({ ...payload, tid: 'ticket-2' })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    expect(await verifyTicketToken(`${forged}.${sig}`, opts())).toEqual({ ok: false, reason: 'bad_signature' });
  });
  it('rejects a token signed by a different key under the same kid', async () => {
    const other = await signTicketToken(payload, b.sign);
    expect(await verifyTicketToken(other, opts())).toEqual({ ok: false, reason: 'bad_signature' });
  });
  it('rejects unknown key ids, including prototype property names', async () => {
    expect(await verifyTicketToken(await signTicketToken({ ...payload, kid: 'k9' }, a.sign), opts())).toEqual({ ok: false, reason: 'unknown_key' });
    expect(await verifyTicketToken(await signTicketToken({ ...payload, kid: 'constructor' }, a.sign), opts())).toEqual({ ok: false, reason: 'unknown_key' });
  });
  it('rejects expired tokens, treating exp as exclusive', async () => {
    expect(await verifyTicketToken(token, { ...opts(), nowSeconds: payload.exp })).toEqual({ ok: false, reason: 'expired' });
    expect((await verifyTicketToken(token, { ...opts(), nowSeconds: payload.exp - 1 })).ok).toBe(true);
  });
  it('rejects tokens for another event when an event is expected', async () => {
    expect(await verifyTicketToken(token, { ...opts(), expectedEventId: 'event-2' })).toEqual({ ok: false, reason: 'wrong_event' });
  });
  it.each(['', 'abc', 'a.b.c', '!!!.???', `${token}.extra`])('treats %j as malformed', async (t) => {
    const r = await verifyTicketToken(t, opts());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('malformed');
  });
  it('rejects a payload with the wrong shape even if correctly signed', async () => {
    const bad = await signTicketToken({ ...payload, exp: 'soon' as unknown as number }, a.sign);
    expect(await verifyTicketToken(bad, opts())).toEqual({ ok: false, reason: 'malformed' });
  });
});
