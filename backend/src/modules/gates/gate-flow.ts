import { randomBytes, randomUUID } from 'node:crypto';
import { toCsv } from '../analytics';
import { AppError, signTicketToken, verifyTicketToken } from '../../shared';
import type { Handler, HandlerMap } from '../../shared';
import type { CreateEventBody, ParticipantImportBody } from '../events';
import { eventView } from '../events/events-flow';
import type * as gates from './schemas';
import { gateAllowsTicketType } from './schemas';
import type * as tickets from '../ticketing/schemas';
import type { Principal } from '../../shared/types';
import type { KmsTicketSigner, TicketMailer } from '../ticketing';
import type { z } from 'zod';
import { DEVICE_TOKEN_PREFIX } from '../../shared/aws/cognito-auth';
import { parseParticipants } from '../../shared/aws/participants-csv';
import type { ConflictItem, GateFlowStore, GateItem } from '../../shared/aws/store';
import { sha256Hex } from '../../shared/aws/store';
import type { Direction, ScanRecord, ScanResult } from '../../shared/aws/store';

type Body<T extends z.ZodType> = z.infer<T>;
export interface FlowDeps {
  store: GateFlowStore;
  signer: Pick<KmsTicketSigner, 'kid' | 'sign' | 'verificationKeys' | 'publicKeyRaw'>;
  mailer: TicketMailer;
  ticketTtlDays: number;
  now?: () => Date;
}

const ENROLLMENT_TTL_SECONDS = 15 * 60;
const SYNC_INTERVAL_SECONDS = 30;

const user = (p: Principal | null) => { if (p?.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.'); return p; };
const device = (p: Principal | null) => { if (p?.kind !== 'device') throw new AppError('FORBIDDEN', 'Scanner device credentials required.'); return p; };
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

/** Operations this deployment implements. Everything else answers 501. Used by OpenAPI generation and checked against the handler map. */
export const GATE_FLOW_OPERATION_IDS = [
  'events.create', 'events.importParticipants', 'events.listParticipants', 'gates.create', 'gates.list', 'gates.createEnrollmentCode',
  'gates.enrollDevice', 'gates.getDeviceConfig', 'gates.submitScan', 'gates.syncScans', 'gates.headcount', 'gates.exportAttendance',
  'ticketing.getVerificationKeys', 'ticketing.getOfflineSnapshot', 'gates.manualAttendance',
  'gates.listConflicts', 'gates.resolveConflict', 'gates.scanAuditLog', 'ticketing.revokeTicket', 'ticketing.verify',
  'gates.update', 'gates.setTicketTypes', 'gates.assignVolunteer', 'gates.unassignVolunteer', 'gates.revokeDevice',
  'gates.issueCertificates', 'gates.listMyCertificates', 'gates.verifyCertificate',
] as const;

/** Handlers for the serverless gate flow only. Every other operationId stays unregistered (HTTP 501). */
export function createGateFlowHandlers(d: FlowDeps): HandlerMap {
  const now = d.now ?? (() => new Date());
  const { store } = d;

  const createEvent: Handler = async ({ principal, body }) => {
    const u = user(principal);
    const b = body as Body<typeof CreateEventBody>;
    const e = await store.createEvent({ ownerSub: u.userId, title: b.title, description: b.description, category: b.category, venueName: b.venueName ?? null, capacity: b.capacity ?? null, registrationOpensAt: b.registrationOpensAt ?? null, registrationClosesAt: b.registrationClosesAt ?? null, venueAddress: b.venueAddress ?? null, eligibility: b.eligibility ?? null, startsAt: b.startsAt ?? null, endsAt: b.endsAt ?? null });
    return eventView(e);
  };

  const gateView = (g: GateItem, volunteerIds: string[] = []) =>
    ({ id: g.gateId, eventId: g.eventId, name: g.name, capacity: g.capacity, status: g.status, ticketTypeIds: g.ticketTypeIds ?? [], volunteerIds });
  const volunteersOf = async (g: GateItem) => gateView(g, (await store.listVolunteers(g.eventId)).filter((v) => v.gateId === g.gateId).map((v) => v.userId));

  const importParticipants: Handler = async ({ params, body }) => {
    const b = body as Body<typeof ParticipantImportBody>;
    if (!b.csv) throw new AppError('UNPROCESSABLE', 'This deployment accepts the CSV inline (field "csv"); "uploadId" is not supported.');
    const event = await store.getEvent(params.eventId!);
    if (!event) throw new AppError('NOT_FOUND', 'Event not found.');
    if (event.status === 'cancelled') throw new AppError('CONFLICT', 'Event is cancelled.');
    let parsed: ReturnType<typeof parseParticipants>;
    try { parsed = parseParticipants(b.csv); } catch (e) { throw new AppError('UNPROCESSABLE', (e as Error).message); }
    const errors = [...parsed.errors];
    if (b.dryRun) return { accepted: parsed.valid.length, rejected: errors.length, errors };

    // shortcut: tickets are issued for any non-cancelled event; the approval/publish workflow is not part of this flow. Upgrade when events lifecycle is implemented.
    const expiresAt = new Date(now().getTime() + d.ticketTtlDays * 86_400_000).toISOString();
    let issued = 0, sent = 0, failed = 0;
    for (const p of parsed.valid) {
      const ticket = await store.addParticipant(event.eventId, { email: p.email, name: p.name, expiresAt });
      if (!ticket) { errors.push({ row: p.row, message: 'already has a ticket for this event' }); continue; }
      issued++;
      try {
        const qrToken = await signTicketToken({ v: 1, kid: d.signer.kid, tid: ticket.ticketId, eid: event.eventId, tt: 'general', exp: Math.floor(Date.parse(expiresAt) / 1000) }, d.signer.sign);
        await d.mailer.sendTicket({ to: p.email, ticketId: ticket.ticketId, eventTitle: event.title, qrToken, recipientName: p.name });
        await store.setEmailStatus(event.eventId, ticket.ticketId, 'sent');
        sent++;
      } catch (err) {
        const e = err as { name?: string; message?: string };
        console.error(JSON.stringify({ msg: 'ticket email failed', ticketId: ticket.ticketId, errorName: e.name, errorMessage: e.message }));
        await store.setEmailStatus(event.eventId, ticket.ticketId, 'failed').catch(() => undefined);
        failed++;
        errors.push({ row: p.row, message: 'ticket issued but email could not be sent' });
      }
    }
    return { accepted: issued, rejected: errors.filter((e) => !e.message.startsWith('ticket issued')).length, ticketsIssued: issued, emailsSent: sent, emailsFailed: failed, errors };
  };

  const listParticipants: Handler = async ({ params }) => {
    const tickets = await store.listTickets(params.eventId!);
    return { items: tickets.map((t) => ({ userId: t.ticketId, email: t.email, displayName: t.name, status: t.revoked ? 'revoked' : t.state })), nextCursor: null };
  };

  const enrollmentCode: Handler = async ({ params }) => {
    const gateId = params.gateId!;
    const eventId = await store.getGateEventId(gateId);
    if (!eventId) throw new AppError('NOT_FOUND', 'Gate not found.');
    const code = randomBytes(8).toString('base64url').replace(/[-_]/g, 'x').slice(0, 10).toUpperCase();
    const exp = Math.floor(now().getTime() / 1000) + ENROLLMENT_TTL_SECONDS;
    await store.createEnrollmentCode(sha256Hex(code), eventId, gateId, exp);
    return { code, expiresAt: new Date(exp * 1000).toISOString() };
  };

  const enrollDevice: Handler = async ({ body }) => {
    const b = body as Body<typeof gates.EnrollDeviceBody>;
    const hit = await store.consumeEnrollmentCode(sha256Hex(b.code.toUpperCase()), Math.floor(now().getTime() / 1000));
    if (!hit) throw new AppError('FORBIDDEN', 'Enrolment code is invalid, expired or already used.');
    const token = DEVICE_TOKEN_PREFIX + randomBytes(32).toString('base64url');
    const dev = await store.createDevice({ eventId: hit.eventId, gateId: hit.gateId, name: b.deviceName, publicKey: b.devicePublicKey }, sha256Hex(token));
    return { deviceId: dev.deviceId, deviceToken: token, gateId: hit.gateId, eventId: hit.eventId };
  };

  const deviceConfig: Handler = async ({ principal }) => {
    const p = device(principal);
    const g = await store.getGate(p.eventId, p.gateId);
    if (!g) throw new AppError('NOT_FOUND', 'Gate not found.');
    return { gate: gateView(g), serverTime: now().toISOString(), syncIntervalSeconds: SYNC_INTERVAL_SECONDS };
  };

  /** Verifies the QR token, then admits at most once. `at` is the instant used for the expiry check. */
  async function processScan(p: Extract<Principal, { kind: 'device' }>, s: Body<typeof gates.ScanSubmission>, at: Date, gateOf: () => Promise<GateItem | null>): Promise<ScanRecord> {
    const base = { scanId: s.scanId, eventId: p.eventId, gateId: p.gateId, deviceId: p.deviceId, direction: s.direction as Direction, method: s.method, scannedAt: s.scannedAt, localResult: s.localResult };
    const prior = await store.getScan(p.eventId, s.scanId);
    if (prior) return prior;
    // Leaving is never refused for expiry: someone inside an expired ticket must still be counted out, or the headcount stays wrong.
    const v = await verifyTicketToken(s.qrToken, { keys: await d.signer.verificationKeys(), nowSeconds: s.direction === 'exit' ? 0 : Math.floor(at.getTime() / 1000), expectedEventId: p.eventId });
    if (!v.ok) {
      const result: ScanResult = v.reason === 'expired' ? 'expired' : v.reason === 'wrong_event' ? 'wrong_event' : 'invalid_signature';
      return store.recordRejected({ ...base, ticketId: null, result, receivedAt: now().toISOString() });
    }
    // Allocation is read from the device's own gate (credential) and the ticket type from the verified token; nothing comes from the request body.
    if (s.direction === 'entry' && !gateAllowsTicketType((await gateOf())?.ticketTypeIds, v.payload.tt)) {
      return store.recordRejected({ ...base, ticketId: v.payload.tid, result: 'wrong_gate', receivedAt: now().toISOString() });
    }
    return store.admit({ ...base, ticketId: v.payload.tid });
  }
  const gateLoader = (p: Extract<Principal, { kind: 'device' }>) => { let g: Promise<GateItem | null> | undefined; return () => (g ??= store.getGate(p.eventId, p.gateId)); };
  const outcome = (r: ScanRecord) => ({ scanId: r.scanId, result: r.result, ...(r.duplicateOfScanId ? { duplicateOfScanId: r.duplicateOfScanId } : {}), ...(r.conflictId ? { conflictId: r.conflictId } : {}) });

  /** Online check with no attendance side effects (no scan record, no headcount change). Judged for the device's own event and gate. */
  const verify: Handler = async ({ principal, body }) => {
    const p = device(principal);
    const b = body as Body<typeof tickets.VerifyTicketBody>;
    const v = await verifyTicketToken(b.qrToken, { keys: await d.signer.verificationKeys(), nowSeconds: Math.floor(now().getTime() / 1000), expectedEventId: p.eventId });
    if (!v.ok) return { valid: false, reason: v.reason === 'expired' ? 'expired' : v.reason === 'wrong_event' ? 'wrong_event' : 'invalid_signature' };
    const t = await store.getTicket(p.eventId, v.payload.tid);
    if (!t) return { valid: false, reason: 'unknown_ticket', ticketId: v.payload.tid };
    if (t.revoked) return { valid: false, reason: 'revoked', ticketId: t.ticketId };
    if (b.gateId !== p.gateId || !gateAllowsTicketType((await store.getGate(p.eventId, p.gateId))?.ticketTypeIds, v.payload.tt)) return { valid: false, reason: 'wrong_gate', ticketId: t.ticketId };
    return { valid: true, ticketId: t.ticketId, holder: { displayName: t.name } };
  };

  const submitScan: Handler = async ({ principal, body }) => {
    const p = device(principal);
    const s = body as Body<typeof gates.ScanSubmission>;
    // Online scans are judged at server time; the device clock is not trusted for expiry here.
    return outcome(await processScan(p, s, now(), gateLoader(p)));
  };

  const syncScans: Handler = async ({ principal, body }) => {
    const p = device(principal);
    const batch = (body as Body<typeof gates.SyncScansBody>).scans.slice().sort((a, b) => Date.parse(a.scannedAt) - Date.parse(b.scannedAt));
    const outcomes = [];
    const gateOf = gateLoader(p);
    for (const s of batch) {
      // Offline scans are judged at the earlier of device time and server time: a ticket valid when scanned stays valid,
      // but a device clock set into the future cannot extend expiry. (Device clock is otherwise untrusted.)
      const at = new Date(Math.min(Date.parse(s.scannedAt), now().getTime()));
      outcomes.push(outcome(await processScan(p, s, at, gateOf)));
    }
    return { outcomes };
  };

  /**
   * Organiser override when a QR cannot be scanned. Goes through the same atomic admit() as a scan, so the one-entry-per-ticket
   * rule, gate capacity and headcount behave identically; a repeat answers `duplicate` (pointing at the first). Every attempt is stored with reason and actor.
   */
  const manualAttendance: Handler = async ({ principal, params, body }) => {
    const u = user(principal);
    const b = body as Body<typeof gates.ManualAttendanceBody>;
    const eventId = await store.getGateEventId(params.gateId!);
    if (!eventId) throw new AppError('NOT_FOUND', 'Gate not found.');
    const ticket = await store.getTicket(eventId, b.registrationId);
    if (!ticket) throw new AppError('NOT_FOUND', 'Participant not found for this event.');
    const at = now();
    const rec = { scanId: randomUUID(), eventId, gateId: params.gateId!, deviceId: null, ticketId: ticket.ticketId, direction: b.direction as Direction, method: 'manual' as const, scannedAt: at.toISOString(), reason: b.reason, actorSub: u.userId };
    // Manual entries have no token; the ticket record only carries the implicit general type.
    if (b.direction === 'entry' && !gateAllowsTicketType((await store.getGate(eventId, params.gateId!))?.ticketTypeIds, 'general')) return outcome(await store.recordRejected({ ...rec, result: 'wrong_gate', receivedAt: at.toISOString() }));
    if (b.direction === 'entry' && Date.parse(ticket.expiresAt) <= at.getTime()) return outcome(await store.recordRejected({ ...rec, result: 'expired', receivedAt: at.toISOString() }));
    return outcome(await store.admit(rec));
  };

  const conflictView = (c: ConflictItem) => ({
    id: c.id, eventId: c.eventId, ticketId: c.ticketId, kind: c.kind, status: c.status, scanIds: c.scanIds, detectedAt: c.detectedAt,
    ...(c.resolvedAt ? { resolvedAt: c.resolvedAt, resolvedBy: c.resolvedBy, note: c.note ?? undefined } : {}),
  });
  const listConflicts: Handler = async ({ params }) => {
    const all = await store.listConflicts(params.eventId!);
    return { items: all.sort((a, b) => b.detectedAt.localeCompare(a.detectedAt)).map(conflictView), nextCursor: null };
  };
  /** Open -> resolved|dismissed exactly once. Repeating the same decision is a no-op; a different decision on a closed conflict is a 409. */
  const resolveConflict: Handler = async ({ principal, params, body }) => {
    const u = user(principal);
    const b = body as Body<typeof gates.ResolveConflictBody>;
    const eventId = await store.getConflictEventId(params.conflictId!);
    const r = eventId ? await store.resolveConflict(eventId, params.conflictId!, { resolution: b.resolution, note: b.note, by: u.userId, at: now().toISOString() }) : null;
    if (!r) throw new AppError('NOT_FOUND', 'Conflict not found.');
    if (!r.changed && r.conflict.status !== b.resolution) throw new AppError('CONFLICT', `Conflict was already ${r.conflict.status}.`);
    return conflictView(r.conflict);
  };
  /** Every scan attempt, accepted or not, oldest first. shortcut: returns all of an event's scans in one page; add cursor paging beyond a few thousand scans. */
  const scanAuditLog: Handler = async ({ params }) => {
    const scans = await store.listScans(params.eventId!);
    return {
      items: scans.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)).map((r) => ({
        scanId: r.scanId, ticketId: r.ticketId, gateId: r.gateId, deviceId: r.deviceId, direction: r.direction, method: r.method, result: r.result,
        scannedAt: r.scannedAt, receivedAt: r.receivedAt, ...(r.reason ? { reason: r.reason } : {}), ...(r.actorSub ? { actorId: r.actorSub } : {}),
      })),
      nextCursor: null,
    };
  };

  /**
   * Revocation is a flag on the ticket, checked by the same conditional write that admits entry, so an online scan after this call
   * returns `revoked` immediately. Offline phones learn of it when they next fetch the offline snapshot. Someone already inside can still leave.
   */
  const revokeTicket: Handler = async ({ principal, params, body }) => {
    const u = user(principal);
    const b = body as Body<typeof tickets.RevokeTicketBody>;
    const eventId = await store.getTicketEventId(params.ticketId!);
    const r = eventId ? await store.revokeTicket(eventId, params.ticketId!, { reason: b.reason, by: u.userId, at: now().toISOString() }) : null;
    if (!r) throw new AppError('NOT_FOUND', 'Ticket not found.');
    return { ok: true };
  };

  /** Owners and admins see the event; a volunteer sees only the gates they are assigned to (totals recomputed from those gates). */
  const headcount: Handler = async ({ principal, params }) => {
    const u = user(principal);
    const eventId = params.eventId!;
    if (u.roles.includes('admin') || (await store.getEvent(eventId))?.ownerSub === u.userId) return store.headcount(eventId);
    const mine = new Set((await store.listVolunteers(eventId)).filter((v) => v.userId === u.userId).map((v) => v.gateId));
    const gates = (await store.listGates(eventId)).filter((g) => mine.has(g.gateId));
    const inside = gates.reduce((n, g) => n + g.inside, 0), entries = gates.reduce((n, g) => n + g.entries, 0);
    return { eventId, inside, totalEntries: entries, totalExits: entries - inside, byGate: gates.map((g) => ({ gateId: g.gateId, inside: g.inside, capacity: g.capacity })), asOf: now().toISOString() };
  };

  const updateGate: Handler = async ({ params, body }) => {
    const b = body as Body<typeof gates.UpdateGateBody>;
    const eventId = await store.getGateEventId(params.gateId!);
    const r = eventId ? await store.updateGate(eventId, params.gateId!, b) : null;
    if (!r) throw new AppError('NOT_FOUND', 'Gate not found.');
    if (r === 'below_inside') throw new AppError('CONFLICT', 'Capacity cannot be lower than the number of people currently inside.');
    return volunteersOf(r);
  };
  const setTicketTypes: Handler = async ({ params, body }) => {
    const eventId = await store.getGateEventId(params.gateId!);
    const g = eventId ? await store.setGateTicketTypes(eventId, params.gateId!, (body as Body<typeof gates.GateTicketTypesBody>).ticketTypeIds) : null;
    if (!g) throw new AppError('NOT_FOUND', 'Gate not found.');
    return volunteersOf(g);
  };
  const volunteerChange = (assign: boolean): Handler => async ({ principal, params }) => {
    const u = user(principal);
    const eventId = await store.getGateEventId(params.gateId!);
    const g = eventId ? await store.getGate(eventId, params.gateId!) : null;
    if (!eventId || !g) throw new AppError('NOT_FOUND', 'Gate not found.');
    if (assign) await store.assignVolunteer(eventId, g.gateId, params.userId!, u.userId, now().toISOString());
    else await store.unassignVolunteer(eventId, g.gateId, params.userId!);
    return volunteersOf(g);
  };

  /**
   * One certificate per attended ticket, once: re-running never changes a code already handed out. Attended = entered and not revoked;
   * time on site runs from entry to exit (or now, if still inside). shortcut: only self-registered tickets (they have a user to list the
   * certificate for); CSV-imported attendees get none. Upgrade when certificate delivery by email exists.
   */
  const issueCertificates: Handler = async ({ params, body }) => {
    const minMs = (body as Body<typeof gates.IssueCertificatesBody>).minimumAttendanceMinutes * 60_000;
    const event = await store.getEvent(params.eventId!);
    if (!event) throw new AppError('NOT_FOUND', 'Event not found.');
    const at = now();
    for (const t of await store.listTickets(event.eventId)) {
      if (!t.enteredAt || t.revoked || !t.userId) continue;
      if ((t.exitedAt ? Date.parse(t.exitedAt) : at.getTime()) - Date.parse(t.enteredAt) < minMs) continue;
      await store.issueCertificate({ certId: randomUUID(), eventId: event.eventId, ticketId: t.ticketId, userId: t.userId, holderName: t.name, eventTitle: event.title, verificationCode: randomBytes(12).toString('base64url'), issuedAt: at.toISOString() });
    }
    return { ok: true };
  };
  const myCertificates: Handler = async ({ principal }) => ({
    items: (await store.listUserCertificates(user(principal).userId)).sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
      .map((c) => ({ id: c.certId, eventId: c.eventId, userId: c.userId, verificationCode: c.verificationCode, issuedAt: c.issuedAt, downloadUrl: null, eventTitle: c.eventTitle })),
    nextCursor: null,
  });
  const verifyCertificate: Handler = async ({ params }) => {
    const c = await store.getCertificateByCode(params.code!);
    if (!c) throw new AppError('NOT_FOUND', 'No certificate matches this code.');
    return { valid: true, eventTitle: c.eventTitle, holderName: c.holderName, issuedAt: c.issuedAt };
  };

  const exportAttendance: Handler = async ({ params }) => {
    const tickets = await store.listTickets(params.eventId!);
    return toCsv(['ticket_id', 'name', 'email', 'status', 'entered_at', 'exited_at', 'entry_gate_id'],
      tickets.map((t) => [t.ticketId, t.name, t.email, t.revoked ? 'revoked' : t.state, t.enteredAt ?? '', t.exitedAt ?? '', t.entryGateId ?? '']));
  };

  const verificationKeys: Handler = async ({ principal, params }) => {
    const p = device(principal);
    if (params.eventId !== p.eventId) throw new AppError('FORBIDDEN', 'Device is not enrolled for this event.');
    return { keys: [{ kid: d.signer.kid, algorithm: 'Ed25519', publicKey: b64(await d.signer.publicKeyRaw()), notAfter: null }] };
  };
  const offlineSnapshot: Handler = async (ctx) => {
    const { keys } = (await verificationKeys(ctx)) as { keys: unknown[] };
    const revokedTicketIds = (await store.listTickets(ctx.params.eventId!)).filter((t) => t.revoked).map((t) => t.ticketId);
    // The device's own gate (from its credential) decides which ticket types it may admit; empty = all.
    const gate = await store.getGate(device(ctx.principal).eventId, device(ctx.principal).gateId);
    return { eventId: ctx.params.eventId!, generatedAt: now().toISOString(), revokedTicketIds, allowedTicketTypeIds: gate?.ticketTypeIds ?? [], keys };
  };

  return {
    'events.create': createEvent,
    'events.importParticipants': importParticipants,
    'events.listParticipants': listParticipants,
    'gates.create': async ({ params, body }) => {
      const b = body as Body<typeof gates.CreateGateBody>;
      return gateView(await store.createGate(params.eventId!, { name: b.name, capacity: b.capacity ?? null }));
    },
    'gates.list': async ({ params }) => {
      const [list, vols, devices] = await Promise.all([store.listGates(params.eventId!), store.listVolunteers(params.eventId!), store.listDevices(params.eventId!)]);
      return { items: list.map((g) => ({
        ...gateView(g, vols.filter((v) => v.gateId === g.gateId).map((v) => v.userId)),
        devices: devices.filter((x) => x.gateId === g.gateId).map((x) => ({ id: x.deviceId, name: x.name, status: x.status })),
      })), nextCursor: null };
    },
    'gates.revokeDevice': async ({ params }) => {
      if (!(await store.revokeDevice(params.deviceId!))) throw new AppError('NOT_FOUND', 'Device not found.');
      return { ok: true };
    },
    'gates.update': updateGate,
    'gates.setTicketTypes': setTicketTypes,
    'gates.assignVolunteer': volunteerChange(true),
    'gates.unassignVolunteer': volunteerChange(false),
    'gates.issueCertificates': issueCertificates,
    'gates.listMyCertificates': myCertificates,
    'gates.verifyCertificate': verifyCertificate,
    'gates.createEnrollmentCode': enrollmentCode,
    'gates.enrollDevice': enrollDevice,
    'gates.getDeviceConfig': deviceConfig,
    'gates.submitScan': submitScan,
    'gates.syncScans': syncScans,
    'gates.headcount': headcount,
    'gates.manualAttendance': manualAttendance,
    'gates.listConflicts': listConflicts,
    'gates.resolveConflict': resolveConflict,
    'gates.scanAuditLog': scanAuditLog,
    'ticketing.revokeTicket': revokeTicket,
    'ticketing.verify': verify,
    'gates.exportAttendance': exportAttendance,
    'ticketing.getVerificationKeys': verificationKeys,
    'ticketing.getOfflineSnapshot': offlineSnapshot,
  };
}
