import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backends } from './helpers/flow-app';
import type { Flow } from './helpers/flow-app';

for (const b of backends) {
  describe(`online ticket verification (${b.name})`, () => {
    let f: Flow;
    beforeAll(async () => { f = await b.start(); });
    afterAll(() => f.stop());

    it('answers valid with the holder name and records nothing; rejects revoked, wrong gate and forged tokens', async () => {
      const { eventId, gateIds, ticketIds } = await f.seed(['ana@example.edu', 'ben@example.edu']);
      const dev = await f.device(gateIds[0]!);
      const check = (qrToken: string, gateId = gateIds[0]!) => f.call('POST', '/v1/ticket-verifications', dev, { qrToken, gateId });

      const ok = await check(f.tok('ana@example.edu'));
      expect(ok.body.data).toEqual({ valid: true, ticketId: ticketIds['ana@example.edu'], holder: { displayName: 'ana' } });
      expect((await f.call('GET', `/v1/events/${eventId}/headcount`, f.alice)).body.data.totalEntries).toBe(0);

      expect((await check(f.tok('ana@example.edu'), gateIds[1]!)).body.data).toMatchObject({ valid: false, reason: 'wrong_gate' });
      expect((await check(`${f.tok('ana@example.edu').slice(0, -4)}AAAA`)).body.data).toMatchObject({ valid: false, reason: 'invalid_signature' });
      await f.call('POST', `/v1/tickets/${ticketIds['ben@example.edu']}/revoke`, f.alice, { reason: 'duplicate signup' });
      expect((await check(f.tok('ben@example.edu'))).body.data).toMatchObject({ valid: false, reason: 'revoked' });
      // revoking the phone: listed on its gate, refused for another organiser, then its credential stops working
      const gate = ((await f.call('GET', `/v1/events/${eventId}/gates`, f.alice)).body.data as { id: string; devices: { id: string; status: string }[] }[]).find((g) => g.id === gateIds[0])!;
      const deviceId = gate.devices[0]!.id;
      expect((await f.call('DELETE', `/v1/scanner-devices/${deviceId}`, f.bob)).status).toBe(403);
      expect((await f.call('DELETE', `/v1/scanner-devices/${deviceId}`, f.alice)).status).toBe(200);
      expect((await check(f.tok('ana@example.edu'))).status).toBe(401);
      expect((await f.call('POST', '/v1/ticket-verifications', f.alice, { qrToken: f.tok('ana@example.edu'), gateId: gateIds[0] })).status).toBe(403); // a user token is not a scanner credential
    });
  });
}
