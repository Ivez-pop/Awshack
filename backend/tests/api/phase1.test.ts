import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALICE, backends } from './helpers/flow-app';
import type { Flow } from './helpers/flow-app';

describe.each(backends)('phase 1 gate management on $name', ({ start }) => {
  let f: Flow;
  beforeAll(async () => { f = await start(); }, 90_000);
  afterAll(async () => { await f?.stop(); });

  const headcount = async (eventId: string) => (await f.call('GET', `/v1/events/${eventId}/headcount`, f.alice)).body.data;

  describe('manual attendance', () => {
    it('admits once with a reason, records who and why, and a repeat is a duplicate that does not change the headcount', async () => {
      const { eventId, gateIds, ticketIds } = await f.seed(['ann@example.edu']);
      const url = `/v1/gates/${gateIds[0]}/manual-attendance`;
      const body = { registrationId: ticketIds['ann@example.edu'], direction: 'entry', reason: 'QR smudged at the door' };
      const r1 = await f.call('POST', url, f.alice, body);
      expect(r1.status).toBe(201);
      expect(r1.body.data).toMatchObject({ result: 'accepted' });
      const rec = (await f.store.getScan(eventId, r1.body.data.scanId))!;
      expect(rec).toMatchObject({ method: 'manual', deviceId: null, reason: 'QR smudged at the door', actorSub: ALICE, gateId: gateIds[0], ticketId: ticketIds['ann@example.edu'] });
      expect(await headcount(eventId)).toMatchObject({ inside: 1, totalEntries: 1 });

      const r2 = await f.call('POST', url, f.alice, body);
      expect(r2.body.data).toMatchObject({ result: 'duplicate', duplicateOfScanId: r1.body.data.scanId });
      expect(await headcount(eventId)).toMatchObject({ inside: 1, totalEntries: 1 });
      // the QR path agrees: this ticket has been used
      const viaQr = await f.call('POST', '/v1/scans', await f.device(gateIds[1]!), f.scan(f.tok('ann@example.edu')));
      expect(viaQr.body.data).toMatchObject({ result: 'duplicate', duplicateOfScanId: r1.body.data.scanId });
    });

    it('exit works once; exit without entry is not_admitted; both are recorded', async () => {
      const { eventId, gateIds, ticketIds } = await f.seed(['bo@example.edu', 'cy@example.edu']);
      const post = (email: string, direction: string) => f.call('POST', `/v1/gates/${gateIds[0]}/manual-attendance`, f.alice, { registrationId: ticketIds[email], direction, reason: 'manual check' });
      expect((await post('bo@example.edu', 'exit')).body.data.result).toBe('not_admitted');
      expect((await post('bo@example.edu', 'entry')).body.data.result).toBe('accepted');
      expect((await post('bo@example.edu', 'exit')).body.data.result).toBe('accepted');
      expect((await post('bo@example.edu', 'exit')).body.data.result).toBe('not_admitted');
      expect(await headcount(eventId)).toMatchObject({ inside: 0, totalEntries: 1, totalExits: 1 });
    });

    it('concurrent manual entries and a scanner scan of one ticket admit exactly one', async () => {
      const { eventId, gateIds, ticketIds } = await f.seed(['dee@example.edu']);
      const dev = await f.device(gateIds[1]!);
      const manual = () => f.call('POST', `/v1/gates/${gateIds[0]}/manual-attendance`, f.alice, { registrationId: ticketIds['dee@example.edu'], direction: 'entry', reason: 'race test' });
      const results = await Promise.all([manual(), manual(), manual(), manual(), f.call('POST', '/v1/scans', dev, f.scan(f.tok('dee@example.edu')))]);
      const r = results.map((x) => x.body.data.result as string);
      expect(r.filter((x) => x === 'accepted')).toHaveLength(1);
      expect(r.filter((x) => x === 'duplicate')).toHaveLength(4);
      expect(await headcount(eventId)).toMatchObject({ inside: 1, totalEntries: 1 });
    });

    it('respects gate capacity', async () => {
      const { eventId, gateIds, ticketIds } = await f.seed(['eve@example.edu', 'fay@example.edu'], [{ name: 'Tiny', capacity: 1 }]);
      const post = (email: string) => f.call('POST', `/v1/gates/${gateIds[0]}/manual-attendance`, f.alice, { registrationId: ticketIds[email], direction: 'entry', reason: 'capacity test' });
      expect((await post('eve@example.edu')).body.data.result).toBe('accepted');
      expect((await post('fay@example.edu')).body.data.result).toBe('gate_full');
      expect((await headcount(eventId)).inside).toBe(1);
    });

    it('requires a reason and a known participant of this gate\'s event', async () => {
      const a = await f.seed(['gus@example.edu']);
      const b = await f.seed(['hal@example.edu']);
      const url = `/v1/gates/${a.gateIds[0]}/manual-attendance`;
      const ok = { registrationId: a.ticketIds['gus@example.edu'], direction: 'entry', reason: 'because' };
      expect((await f.call('POST', url, f.alice, { ...ok, reason: undefined })).status).toBe(400);
      expect((await f.call('POST', url, f.alice, { ...ok, reason: '  ' })).status).toBe(400);
      expect((await f.call('POST', url, f.alice, { ...ok, direction: 'sideways' })).status).toBe(400);
      expect((await f.call('POST', url, f.alice, { ...ok, registrationId: crypto.randomUUID() })).status).toBe(404);
      expect((await f.call('POST', url, f.alice, { ...ok, registrationId: b.ticketIds['hal@example.edu'] })).status).toBe(404); // a ticket of another event
      expect((await headcount(a.eventId)).inside).toBe(0);
    });

    it('expired tickets are refused and recorded', async () => {
      const { eventId, gateIds, ticketIds } = await f.seed(['ian@example.edu']);
      f.clock.now = new Date('2026-06-01T00:00:00Z');
      const r = await f.call('POST', `/v1/gates/${gateIds[0]}/manual-attendance`, f.alice, { registrationId: ticketIds['ian@example.edu'], direction: 'entry', reason: 'late guest' });
      f.clock.now = new Date('2026-03-14T09:00:00Z');
      expect(r.body.data.result).toBe('expired');
      expect(await f.store.getScan(eventId, r.body.data.scanId)).toMatchObject({ method: 'manual', reason: 'late guest', result: 'expired' });
      expect((await headcount(eventId)).inside).toBe(0);
    });

    it('only the owning organiser: non-owner 403, student 403, anonymous 401, scanner device 403', async () => {
      const { gateIds, ticketIds } = await f.seed(['jo@example.edu']);
      const url = `/v1/gates/${gateIds[0]}/manual-attendance`;
      const body = { registrationId: ticketIds['jo@example.edu'], direction: 'entry', reason: 'not allowed' };
      expect((await f.call('POST', url, f.bob, body)).status).toBe(403);
      expect((await f.call('POST', url, f.student, body)).status).toBe(403);
      expect((await f.call('POST', url, null, body)).status).toBe(401);
      expect((await f.call('POST', url, await f.device(gateIds[1]!), body)).status).toBe(403);
      expect((await f.call('POST', `/v1/gates/${crypto.randomUUID()}/manual-attendance`, f.alice, body)).status).toBe(403); // unknown gate: never owned
    });
  });

  describe('scan conflicts', () => {
    /** Phone B was offline and admitted a ticket that phone A already admitted. */
    async function makeConflict(email: string) {
      const seeded = await f.seed([email]);
      const dev = await f.device(seeded.gateIds[1]!);
      const t = f.tok(email);
      const first = f.scan(t, { method: 'qr_offline', scannedAt: '2026-03-14T08:00:00Z', localResult: 'accepted' });
      const second = f.scan(t, { method: 'qr_offline', scannedAt: '2026-03-14T08:30:00Z', localResult: 'accepted' });
      const r = await f.call('POST', '/v1/scans/sync', dev, { scans: [first, second] });
      expect(r.body.data.outcomes.find((o: { scanId: string }) => o.scanId === second.scanId)).toMatchObject({ result: 'duplicate', conflictId: second.scanId });
      return { ...seeded, first, second };
    }

    it('lists an event\'s conflicts for its owner only', async () => {
      const { eventId, first, second, ticketIds } = await makeConflict('kai@example.edu');
      const r = await f.call('GET', `/v1/events/${eventId}/scan-conflicts`, f.alice);
      expect(r.status).toBe(200);
      expect(r.body.data).toEqual([expect.objectContaining({ id: second.scanId, eventId, ticketId: ticketIds['kai@example.edu'], kind: 'offline_double_entry', status: 'open', scanIds: [first.scanId, second.scanId] })]);
      for (const [who, token] of [['non-owner', f.bob], ['student', f.student]] as const) expect((await f.call('GET', `/v1/events/${eventId}/scan-conflicts`, token)).status, who).toBe(403);
      expect((await f.call('GET', `/v1/events/${eventId}/scan-conflicts`, null)).status).toBe(401);
    });

    it('resolves exactly once; the same decision repeats harmlessly, a different one is a 409; headcount is untouched', async () => {
      const { eventId, second } = await makeConflict('lee@example.edu');
      const url = `/v1/scan-conflicts/${second.scanId}/resolution`;
      const before = (await f.call('GET', `/v1/events/${eventId}/headcount`, f.alice)).body.data;
      const r1 = await f.call('POST', url, f.alice, { resolution: 'resolved', note: 'checked CCTV, one person' });
      expect(r1.status).toBe(200);
      expect(r1.body.data).toMatchObject({ id: second.scanId, status: 'resolved', resolvedBy: ALICE, note: 'checked CCTV, one person' });
      const r2 = await f.call('POST', url, f.alice, { resolution: 'resolved' });
      expect(r2.status).toBe(200);
      expect(r2.body.data.resolvedAt).toBe(r1.body.data.resolvedAt);
      expect((await f.call('POST', url, f.alice, { resolution: 'dismissed' })).status).toBe(409);
      expect((await f.call('GET', `/v1/events/${eventId}/scan-conflicts`, f.alice)).body.data[0].status).toBe('resolved');
      expect(await f.call('GET', `/v1/events/${eventId}/headcount`, f.alice).then((x) => x.body.data.inside)).toBe(before.inside);
    });

    it('racing resolutions: one decision wins, every caller gets a consistent answer', async () => {
      const { second } = await makeConflict('mia@example.edu');
      const url = `/v1/scan-conflicts/${second.scanId}/resolution`;
      const rs = await Promise.all(['resolved', 'dismissed', 'resolved', 'dismissed'].map((resolution) => f.call('POST', url, f.alice, { resolution })));
      const winner = rs.find((x) => x.status === 200)!.body.data.status;
      for (const [i, x] of rs.entries()) expect(x.status, `request ${i}`).toBe(['resolved', 'dismissed', 'resolved', 'dismissed'][i] === winner ? 200 : 409);
    });

    it('resolution checks ownership from the token: non-owner 403, student 403, anonymous 401, unknown id 403', async () => {
      const { eventId, second } = await makeConflict('ned@example.edu');
      const url = `/v1/scan-conflicts/${second.scanId}/resolution`;
      expect((await f.call('POST', url, f.bob, { resolution: 'dismissed' })).status).toBe(403);
      expect((await f.call('POST', url, f.student, { resolution: 'dismissed' })).status).toBe(403);
      expect((await f.call('POST', url, null, { resolution: 'dismissed' })).status).toBe(401);
      expect((await f.call('POST', `/v1/scan-conflicts/${crypto.randomUUID()}/resolution`, f.alice, { resolution: 'dismissed' })).status).toBe(403);
      expect((await f.call('POST', url, f.alice, { resolution: 'maybe' })).status).toBe(400);
      expect((await f.call('GET', `/v1/events/${eventId}/scan-conflicts`, f.alice)).body.data[0].status).toBe('open'); // none of the above changed it
    });

    it('other disagreements are flagged too: a phone admitted someone the server will not (gate full, expired)', async () => {
      const { eventId, gateIds } = await f.seed(['ola@example.edu', 'pat@example.edu', 'quin@example.edu'], [{ name: 'Tiny', capacity: 1 }]);
      const dev = await f.device(gateIds[0]!);
      const mk = (email: string, at: string) => f.scan(f.tok(email), { method: 'qr_offline', scannedAt: at, localResult: 'accepted' });
      const a = mk('ola@example.edu', '2026-03-14T08:00:00Z'), b = mk('pat@example.edu', '2026-03-14T08:01:00Z');
      const r = await f.call('POST', '/v1/scans/sync', dev, { scans: [a, b] });
      const res = Object.fromEntries(r.body.data.outcomes.map((o: { scanId: string; result: string }) => [o.scanId, o.result]));
      expect(res).toMatchObject({ [a.scanId]: 'accepted', [b.scanId]: 'gate_full' });

      // a client claiming it admitted a scan stamped after the ticket expired (tickets live 30 days)
      f.clock.now = new Date('2026-06-01T00:00:00Z');
      const stale = mk('quin@example.edu', '2026-05-01T00:00:00Z');
      const r2 = await f.call('POST', '/v1/scans/sync', dev, { scans: [stale] });
      f.clock.now = new Date('2026-03-14T09:00:00Z');
      expect(r2.body.data.outcomes[0]).toMatchObject({ result: 'expired', conflictId: stale.scanId });

      const list = (await f.call('GET', `/v1/events/${eventId}/scan-conflicts`, f.alice)).body.data as { id: string; kind: string; ticketId: string | null }[];
      expect(list.find((c) => c.id === b.scanId)).toMatchObject({ kind: 'headcount_mismatch' });
      expect(list.find((c) => c.id === stale.scanId)).toMatchObject({ kind: 'expired_ticket', ticketId: null });
      expect((await f.call('GET', `/v1/events/${eventId}/headcount`, f.alice)).body.data.inside).toBe(1);
    });
  });

  describe('scan audit log', () => {
    it('lists every attempt, oldest first, with manual reasons and actors; owner only', async () => {
      const { eventId, gateIds, ticketIds } = await f.seed(['ray@example.edu', 'sue@example.edu']);
      const dev = await f.device(gateIds[0]!);
      const ok = f.scan(f.tok('ray@example.edu'));
      await f.call('POST', '/v1/scans', dev, ok);
      await f.call('POST', '/v1/scans', dev, f.scan(f.tok('ray@example.edu'))); // duplicate
      await f.call('POST', '/v1/scans', dev, f.scan('x'.repeat(40))); // forged
      const manual = await f.call('POST', `/v1/gates/${gateIds[1]}/manual-attendance`, f.alice, { registrationId: ticketIds['sue@example.edu'], direction: 'entry', reason: 'phone died' });

      const r = await f.call('GET', `/v1/events/${eventId}/scan-audit-log`, f.alice);
      expect(r.status).toBe(200);
      const rows = r.body.data as { scanId: string; result: string; method: string; deviceId: string | null; reason?: string; actorId?: string; receivedAt: string }[];
      expect(rows.map((x) => x.result).sort()).toEqual(['accepted', 'accepted', 'duplicate', 'invalid_signature']);
      expect(rows.map((x) => x.receivedAt)).toEqual([...rows.map((x) => x.receivedAt)].sort());
      expect(rows.find((x) => x.scanId === ok.scanId)).toMatchObject({ method: 'qr_online', result: 'accepted' });
      expect(rows.find((x) => x.scanId === manual.body.data.scanId)).toMatchObject({ method: 'manual', deviceId: null, reason: 'phone died', actorId: ALICE });
      for (const [who, token] of [['non-owner', f.bob], ['student', f.student], ['device', dev]] as const) expect((await f.call('GET', `/v1/events/${eventId}/scan-audit-log`, token)).status, who).toBe(403);
      expect((await f.call('GET', `/v1/events/${eventId}/scan-audit-log`, null)).status).toBe(401);
    });
  });

  describe('ticket revocation', () => {
    const revoke = (ticketId: string, token: string | null = f.alice, reason = 'refund issued') => f.call('POST', `/v1/tickets/${ticketId}/revoke`, token, { reason });

    it('online scans are rejected at once, in the audit log, participants list and CSV; revoking again is harmless', async () => {
      const { eventId, gateIds, ticketIds } = await f.seed(['tia@example.edu']);
      const dev = await f.device(gateIds[0]!);
      const id = ticketIds['tia@example.edu']!;
      const r = await revoke(id);
      expect(r.status).toBe(200);
      expect(r.body.data).toEqual({ ok: true });
      expect((await revoke(id)).status).toBe(200);

      const s1 = await f.call('POST', '/v1/scans', dev, f.scan(f.tok('tia@example.edu')));
      expect(s1.body.data.result).toBe('revoked');
      expect((await f.call('GET', `/v1/events/${eventId}/headcount`, f.alice)).body.data).toMatchObject({ inside: 0, totalEntries: 0 });
      expect((await f.call('GET', `/v1/events/${eventId}/participants`, f.alice)).body.data[0].status).toBe('revoked');
      expect((await f.call('GET', `/v1/events/${eventId}/attendance.csv`, f.alice)).body).toContain('tia@example.edu,revoked,');
      const log = (await f.call('GET', `/v1/events/${eventId}/scan-audit-log`, f.alice)).body.data;
      expect(log.map((x: { result: string }) => x.result)).toEqual(['revoked']);
      const manual = await f.call('POST', `/v1/gates/${gateIds[0]}/manual-attendance`, f.alice, { registrationId: id, direction: 'entry', reason: 'let them in' });
      expect(manual.body.data.result).toBe('revoked'); // an organiser override cannot bypass revocation either
    });

    it('requires a reason; checks ownership from the token (non-owner 403, student 403, device 403, anonymous 401, unknown ticket 403)', async () => {
      const { gateIds, ticketIds } = await f.seed(['uma@example.edu']);
      const id = ticketIds['uma@example.edu']!;
      expect((await f.call('POST', `/v1/tickets/${id}/revoke`, f.alice, { reason: 'x' })).status).toBe(400);
      expect((await f.call('POST', `/v1/tickets/${id}/revoke`, f.alice, {})).status).toBe(400);
      expect((await revoke(id, f.bob)).status).toBe(403);
      expect((await revoke(id, f.student)).status).toBe(403);
      expect((await revoke(id, await f.device(gateIds[0]!))).status).toBe(403);
      expect((await revoke(id, null)).status).toBe(401);
      expect((await revoke(crypto.randomUUID())).status).toBe(403);
      // none of that revoked it
      expect((await f.call('POST', '/v1/scans', await f.device(gateIds[1]!), f.scan(f.tok('uma@example.edu')))).body.data.result).toBe('accepted');
    });

    it('someone already inside can still leave, so the headcount stays true', async () => {
      const { eventId, gateIds, ticketIds } = await f.seed(['vic@example.edu']);
      const dev = await f.device(gateIds[0]!);
      expect((await f.call('POST', '/v1/scans', dev, f.scan(f.tok('vic@example.edu')))).body.data.result).toBe('accepted');
      await revoke(ticketIds['vic@example.edu']!);
      expect((await f.call('POST', '/v1/scans', dev, f.scan(f.tok('vic@example.edu')))).body.data.result).toBe('revoked'); // no way back in
      expect((await f.call('POST', '/v1/scans', dev, f.scan(f.tok('vic@example.edu'), { direction: 'exit' }))).body.data.result).toBe('accepted');
      expect((await f.call('GET', `/v1/events/${eventId}/headcount`, f.alice)).body.data).toMatchObject({ inside: 0, totalEntries: 1, totalExits: 1 });
    });

    it('revoking while scans race: the headcount always equals the admissions, and every scan after the revoke is rejected', async () => {
      const { eventId, gateIds, ticketIds } = await f.seed(['wes@example.edu']);
      const dev = await f.device(gateIds[0]!);
      const t = f.tok('wes@example.edu');
      const results = await Promise.all([revoke(ticketIds['wes@example.edu']!), ...Array.from({ length: 6 }, () => f.call('POST', '/v1/scans', dev, f.scan(t)))]);
      const admitted = results.slice(1).filter((x) => x.body.data.result === 'accepted').length;
      expect(admitted).toBeLessThanOrEqual(1);
      expect((await f.call('GET', `/v1/events/${eventId}/headcount`, f.alice)).body.data.inside).toBe(admitted);
      expect((await f.call('POST', '/v1/scans', dev, f.scan(t))).body.data.result).toBe('revoked');
    });

    it('offline snapshot lists revoked tickets, for the device\'s own event only', async () => {
      const a = await f.seed(['xan@example.edu']);
      const b = await f.seed(['yu@example.edu']);
      const dev = await f.device(a.gateIds[0]!);
      const snap = () => f.call('GET', `/v1/events/${a.eventId}/offline-snapshot`, dev);
      expect((await snap()).body.data.revokedTicketIds).toEqual([]);
      await revoke(a.ticketIds['xan@example.edu']!);
      await revoke(b.ticketIds['yu@example.edu']!);
      expect((await snap()).body.data.revokedTicketIds).toEqual([a.ticketIds['xan@example.edu']]);
      expect((await f.call('GET', `/v1/events/${b.eventId}/offline-snapshot`, dev)).status).toBe(403);
    });

    it('a phone that admitted a ticket before it learned of the revocation is flagged when it syncs', async () => {
      const { eventId, gateIds, ticketIds } = await f.seed(['zed@example.edu']);
      const dev = await f.device(gateIds[0]!);
      await revoke(ticketIds['zed@example.edu']!);
      const stale = f.scan(f.tok('zed@example.edu'), { method: 'qr_offline', scannedAt: '2026-03-14T08:50:00Z', localResult: 'accepted' });
      const r = await f.call('POST', '/v1/scans/sync', dev, { scans: [stale] });
      expect(r.body.data.outcomes[0]).toMatchObject({ result: 'revoked', conflictId: stale.scanId });
      const list = (await f.call('GET', `/v1/events/${eventId}/scan-conflicts`, f.alice)).body.data;
      expect(list[0]).toMatchObject({ kind: 'revoked_ticket', ticketId: ticketIds['zed@example.edu'] });
      expect((await f.call('GET', `/v1/events/${eventId}/headcount`, f.alice)).body.data.inside).toBe(0);
    });
  });
});
