import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OTHER_SUB, newEvent, newPhone, startServer } from './harness';
import type { Server } from './harness';

// Phase 1 organiser features through the real web client functions against the real API.
describe('gate management through the web client', () => {
  let s: Server;
  beforeAll(async () => { s = await startServer(); }, 30_000);
  afterAll(async () => { await s.stop(); });

  it('manual entry: recorded once, repeat is a duplicate, headcount and participant status follow, non-owner gets 403', async () => {
    const { web, event, gates, ticketIds } = await newEvent(s, ['m@example.edu']);
    const body = { registrationId: ticketIds['m@example.edu']!, direction: 'entry' as const, reason: 'QR would not scan' };
    const first = await web.manualAttendance(gates[0]!.id, body);
    expect(first.result).toBe('accepted');
    expect(await web.manualAttendance(gates[0]!.id, body)).toMatchObject({ result: 'duplicate', duplicateOfScanId: first.scanId });
    expect(await web.headcount(event.id)).toMatchObject({ inside: 1, totalEntries: 1 });
    expect((await web.listParticipants(event.id))[0]!.status).toBe('inside');
    await expect(s.webAs(OTHER_SUB).manualAttendance(gates[0]!.id, body)).rejects.toMatchObject({ status: 403 });
    await expect(web.manualAttendance(gates[0]!.id, { ...body, reason: '' })).rejects.toMatchObject({ status: 400 });
  });

  it('a scanner phone and a manual entry agree on who is inside', async () => {
    const { web, event, gates, tokens, ticketIds } = await newEvent(s, ['n@example.edu']);
    const phone = await newPhone(s, web, event.id, gates[1]!.id);
    expect(await phone.engine.scan(tokens['n@example.edu']!, 'entry')).toMatchObject({ result: 'accepted' });
    expect(await web.manualAttendance(gates[0]!.id, { registrationId: ticketIds['n@example.edu']!, direction: 'entry', reason: 'second try' })).toMatchObject({ result: 'duplicate' });
    expect((await web.headcount(event.id)).inside).toBe(1);
  });

  it('conflicts and audit log through the web client: an offline double entry is listed, resolved once, and logged', async () => {
    const { web, event, gates, tokens, ticketIds } = await newEvent(s, ['o@example.edu']);
    const online = await newPhone(s, web, event.id, gates[1]!.id);
    const offline = await newPhone(s, web, event.id, gates[0]!.id);
    offline.net.mode = 'down';
    await online.engine.scan(tokens['o@example.edu']!, 'entry');
    const local = await offline.engine.scan(tokens['o@example.edu']!, 'entry');
    offline.net.mode = 'up';
    await offline.engine.sync();

    const [c] = await web.listConflicts(event.id);
    expect(c).toMatchObject({ kind: 'offline_double_entry', status: 'open', ticketId: ticketIds['o@example.edu'], id: 'scanId' in local ? local.scanId : '' });
    expect(await web.resolveConflict(c!.id, { resolution: 'resolved', note: 'same person' })).toMatchObject({ status: 'resolved', note: 'same person' });
    await expect(web.resolveConflict(c!.id, { resolution: 'dismissed' })).rejects.toMatchObject({ status: 409 });
    await expect(s.webAs(OTHER_SUB).resolveConflict(c!.id, { resolution: 'dismissed' })).rejects.toMatchObject({ status: 403 });
    await expect(s.webAs(OTHER_SUB).listConflicts(event.id)).rejects.toMatchObject({ status: 403 });

    await web.manualAttendance(gates[0]!.id, { registrationId: ticketIds['o@example.edu']!, direction: 'entry', reason: 'door check' });
    const log = await web.scanAuditLog(event.id);
    expect(log.map((r) => `${r.method}:${r.result}`)).toEqual(['qr_online:accepted', 'qr_offline:duplicate', 'manual:duplicate']);
    expect(log[2]).toMatchObject({ reason: 'door check', deviceId: null });
    await expect(s.webAs(OTHER_SUB).scanAuditLog(event.id)).rejects.toMatchObject({ status: 403 });
  });

  it('revocation: online scans are rejected at once; offline phones reject only after their next refresh, and are flagged if they admitted first', async () => {
    const { web, event, gates, tokens, ticketIds } = await newEvent(s, ['p@example.edu', 'q@example.edu', 'r@example.edu']);
    const phone = await newPhone(s, web, event.id, gates[0]!.id);

    // online: rejected immediately, nobody counted
    await web.revokeTicket(ticketIds['p@example.edu']!, { reason: 'refunded' });
    expect(await phone.engine.scan(tokens['p@example.edu']!, 'entry')).toMatchObject({ result: 'revoked', source: 'server' });
    expect((await web.listParticipants(event.id)).find((x) => x.email === 'p@example.edu')!.status).toBe('revoked');

    // offline and stale: the phone has not yet heard about q's revocation, so it admits; the server disagrees on sync
    phone.net.mode = 'down';
    await s.webAs().revokeTicket(ticketIds['q@example.edu']!, { reason: 'duplicate purchase' });
    const stale = await phone.engine.scan(tokens['q@example.edu']!, 'entry');
    expect(stale).toMatchObject({ result: 'accepted', source: 'local' });
    phone.net.mode = 'up';
    const report = await phone.engine.sync();
    expect(report.disagreements).toEqual([{ scanId: 'scanId' in stale ? stale.scanId : '', local: 'accepted', server: 'revoked' }]);
    expect((await web.listConflicts(event.id))[0]).toMatchObject({ kind: 'revoked_ticket', ticketId: ticketIds['q@example.edu'] });

    // after the next refresh the same phone rejects q and p with no network at all
    const snap = await phone.refresh();
    expect(snap.revokedTicketIds.sort()).toEqual([ticketIds['p@example.edu']!, ticketIds['q@example.edu']!].sort());
    phone.net.mode = 'down';
    expect(await phone.engine.scan(tokens['q@example.edu']!, 'entry')).toMatchObject({ result: 'revoked', source: 'local' });
    expect(await phone.engine.scan(tokens['r@example.edu']!, 'entry')).toMatchObject({ result: 'accepted', source: 'local' }); // unaffected tickets still pass
    phone.net.mode = 'up';
    expect((await phone.engine.sync()).disagreements).toEqual([]);
    expect((await web.headcount(event.id)).inside).toBe(1); // only r
  });

  it('revoking checks ownership: another organiser gets 403 and the ticket stays valid', async () => {
    const { web, event, gates, tokens, ticketIds } = await newEvent(s, ['t@example.edu']);
    await expect(s.webAs(OTHER_SUB).revokeTicket(ticketIds['t@example.edu']!, { reason: 'not mine to revoke' })).rejects.toMatchObject({ status: 403 });
    const phone = await newPhone(s, web, event.id, gates[0]!.id);
    expect(await phone.engine.scan(tokens['t@example.edu']!, 'entry')).toMatchObject({ result: 'accepted' });
  });
});
