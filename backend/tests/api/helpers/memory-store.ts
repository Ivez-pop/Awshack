import { randomUUID } from 'node:crypto';
import { FINAL_EVENT_STATUSES, GateFlowStore, conflictKindFor, sha256Hex } from '../../../src/shared/aws/store';
import type { CertificateItem, ConflictItem, DeviceItem, EventItem, EventPatch, GateItem, ScanRecord, TicketItem } from '../../../src/shared/aws/store';

/**
 * In-memory stand-in for GateFlowStore (same public methods and results as the DynamoDB version) so the real Fastify app can run
 * without AWS. It mirrors the admit rules (entry once, gate open and under capacity); real atomicity is covered by gate-flow.test.ts on DynamoDB Local.
 */
export class MemoryGateFlowStore {
  private events = new Map<string, EventItem>();
  private gates = new Map<string, GateItem>();
  private tickets = new Map<string, TicketItem>();
  private emails = new Set<string>();
  private codes = new Map<string, { eventId: string; gateId: string; expiresAtEpoch: number; used: boolean }>();
  private devices = new Map<string, DeviceItem>();
  private tokens = new Map<string, { deviceId: string; eventId: string; gateId: string; status: string }>();
  private scans = new Map<string, ScanRecord>();
  private conflicts = new Map<string, ConflictItem>();
  private volunteers = new Map<string, { gateId: string; userId: string; eventId: string }>();
  private certs = new Map<string, CertificateItem>();

  async createEvent(e: Omit<EventItem, 'eventId' | 'createdAt' | 'status' | 'version'>) {
    const item: EventItem = { ...e, eventId: randomUUID(), createdAt: new Date().toISOString(), status: 'draft', version: 1 };
    this.events.set(item.eventId, item);
    return item;
  }
  async getEvent(id: string) { return this.events.get(id) ?? null; }
  async listEvents() { return [...this.events.values()].reverse(); }
  async updateEvent(id: string, patch: EventPatch, expectedVersion?: number) {
    const e = this.events.get(id);
    if (!e) return 'missing' as const;
    if (FINAL_EVENT_STATUSES.includes(e.status)) return 'final' as const;
    if (expectedVersion !== undefined && e.version !== expectedVersion) return 'stale' as const;
    const next = { ...e, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)), version: e.version + 1 };
    this.events.set(id, next);
    return next;
  }
  async cancelEvent(id: string, reason: string) {
    const e = this.events.get(id);
    if (!e) return 'missing' as const;
    if (e.status !== 'published') return 'conflict' as const;
    const next = { ...e, status: 'cancelled', cancelReason: reason, version: e.version + 1 };
    this.events.set(id, next);
    return next;
  }
  async publishEvent(id: string) {
    const e = this.events.get(id);
    if (!e) return null;
    if (e.status !== 'approved') return { event: e, changed: false };
    const next = { ...e, status: 'published', version: e.version + 1 };
    this.events.set(id, next);
    return { event: next, changed: true };
  }
  /** Test-only: stands in for the admin approval (AdminStore), which the memory app does not wire. */
  setStatus(id: string, status: string) { const e = this.events.get(id)!; this.events.set(id, { ...e, status }); }
  async createGate(eventId: string, g: { name: string; capacity: number | null }) {
    if (!this.events.has(eventId)) throw new Error('event missing');
    const item: GateItem = { gateId: randomUUID(), eventId, name: g.name, capacity: g.capacity, status: 'open', inside: 0, entries: 0 };
    this.gates.set(item.gateId, item);
    return item;
  }
  async listGates(eventId: string) { return [...this.gates.values()].filter((g) => g.eventId === eventId); }
  async getGateEventId(gateId: string) { return this.gates.get(gateId)?.eventId ?? null; }
  async getGate(eventId: string, gateId: string) { const g = this.gates.get(gateId); return g && g.eventId === eventId ? g : null; }

  async updateGate(eventId: string, gateId: string, p: { name?: string; capacity?: number; status?: 'open' | 'closed' }) {
    const g = await this.getGate(eventId, gateId);
    if (!g) return null;
    if (p.capacity !== undefined && g.inside > p.capacity) return 'below_inside' as const;
    Object.assign(g, p);
    return g;
  }
  async setGateTicketTypes(eventId: string, gateId: string, ids: string[]) {
    const g = await this.getGate(eventId, gateId);
    if (g) g.ticketTypeIds = [...new Set(ids)];
    return g;
  }
  async assignVolunteer(eventId: string, gateId: string, userId: string) { this.volunteers.set(`${gateId}#${userId}`, { gateId, userId, eventId }); }
  async unassignVolunteer(_eventId: string, gateId: string, userId: string) { this.volunteers.delete(`${gateId}#${userId}`); }
  async listVolunteers(eventId: string) { return [...this.volunteers.values()].filter((v) => v.eventId === eventId); }
  async isVolunteerAssigned(_eventId: string, gateId: string, userId: string) { return this.volunteers.has(`${gateId}#${userId}`); }
  async issueCertificate(c: CertificateItem) {
    if ([...this.certs.values()].some((x) => x.ticketId === c.ticketId)) return false;
    this.certs.set(c.verificationCode, c);
    return true;
  }
  async getCertificateByCode(code: string) { return this.certs.get(code) ?? null; }
  async listUserCertificates(userId: string) { return [...this.certs.values()].filter((c) => c.userId === userId); }

  async addParticipant(eventId: string, p: { email: string; name: string; expiresAt: string }) {
    const key = `${eventId}|${sha256Hex(p.email)}`;
    if (this.emails.has(key)) return null;
    this.emails.add(key);
    const t: TicketItem = { ticketId: randomUUID(), eventId, email: p.email, name: p.name, state: 'issued', expiresAt: p.expiresAt, emailStatus: 'pending' };
    this.tickets.set(t.ticketId, t);
    return t;
  }
  async getTicketEventId(ticketId: string) { return this.tickets.get(ticketId)?.eventId ?? null; }
  async revokeTicket(eventId: string, ticketId: string, r: { reason: string; by: string; at: string }) {
    const t = this.tickets.get(ticketId);
    if (!t || t.eventId !== eventId) return null;
    if (t.revoked) return { ticket: t, changed: false };
    Object.assign(t, { revoked: true, revokedAt: r.at, revokedReason: r.reason, revokedBy: r.by });
    return { ticket: t, changed: true };
  }
  async getTicket(eventId: string, ticketId: string) { const t = this.tickets.get(ticketId); return t && t.eventId === eventId ? t : null; }
  async listTickets(eventId: string) { return [...this.tickets.values()].filter((t) => t.eventId === eventId); }
  async setEmailStatus(eventId: string, ticketId: string, status: 'sent' | 'failed') { const t = await this.getTicket(eventId, ticketId); if (t) t.emailStatus = status; }

  async createEnrollmentCode(hash: string, eventId: string, gateId: string, expiresAtEpoch: number) { this.codes.set(hash, { eventId, gateId, expiresAtEpoch, used: false }); }
  async consumeEnrollmentCode(hash: string, nowEpoch: number) {
    const c = this.codes.get(hash);
    if (!c || c.used || c.expiresAtEpoch <= nowEpoch) return null;
    c.used = true;
    return { eventId: c.eventId, gateId: c.gateId };
  }
  async createDevice(d: Omit<DeviceItem, 'deviceId' | 'status'>, tokenHash: string) {
    const item: DeviceItem = { ...d, deviceId: randomUUID(), status: 'active' };
    this.devices.set(item.deviceId, item);
    this.tokens.set(tokenHash, { deviceId: item.deviceId, eventId: d.eventId, gateId: d.gateId, status: 'active' });
    return item;
  }
  async findDeviceByTokenHash(h: string) { return this.tokens.get(h) ?? null; }
  async getDeviceEventId(id: string) { return this.devices.get(id)?.eventId ?? null; }
  async listDevices(eventId: string) { return [...this.devices.values()].filter((d) => d.eventId === eventId); }
  async revokeDevice(id: string) {
    const d = this.devices.get(id);
    if (!d) return false;
    this.devices.set(id, { ...d, status: 'revoked' as const });
    for (const [h, t] of this.tokens) if (t.deviceId === id) this.tokens.set(h, { ...t, status: 'revoked' });
    return true;
  }

  async getScan(eventId: string, scanId: string) { const s = this.scans.get(scanId); return s && s.eventId === eventId ? s : null; }
  async recordRejected(rec: ScanRecord) {
    const kind = conflictKindFor(rec);
    if (kind && !this.conflicts.has(rec.scanId)) {
      this.conflicts.set(rec.scanId, { id: rec.scanId, eventId: rec.eventId, ticketId: rec.ticketId, kind, status: 'open', scanIds: [rec.duplicateOfScanId, rec.scanId].filter((x): x is string => !!x), detectedAt: new Date().toISOString() });
    }
    if (!this.scans.has(rec.scanId)) this.scans.set(rec.scanId, kind ? { ...rec, conflictId: rec.scanId } : rec);
    return this.scans.get(rec.scanId)!;
  }
  async listConflicts(eventId: string) { return [...this.conflicts.values()].filter((c) => c.eventId === eventId); }
  async getConflictEventId(id: string) { return this.conflicts.get(id)?.eventId ?? null; }
  async resolveConflict(eventId: string, id: string, r: { resolution: 'resolved' | 'dismissed'; note?: string; by: string; at: string }) {
    const c = this.conflicts.get(id);
    if (!c || c.eventId !== eventId) return null;
    if (c.status !== 'open') return { conflict: c, changed: false };
    Object.assign(c, { status: r.resolution, resolvedAt: r.at, resolvedBy: r.by, note: r.note });
    return { conflict: c, changed: true };
  }
  async listScans(eventId: string) { return [...this.scans.values()].filter((x) => x.eventId === eventId); }
  async admit(rec: Omit<ScanRecord, 'result' | 'receivedAt'> & { ticketId: string }) {
    const existing = await this.getScan(rec.eventId, rec.scanId);
    if (existing) return existing;
    const receivedAt = new Date().toISOString();
    const ticket = await this.getTicket(rec.eventId, rec.ticketId);
    if (!ticket) return this.recordRejected({ ...rec, result: 'unknown_ticket', receivedAt });
    const entry = rec.direction === 'entry';
    if (entry) {
      if (ticket.revoked) return this.recordRejected({ ...rec, result: 'revoked', receivedAt });
      if (ticket.state !== 'issued') {
        return this.recordRejected({ ...rec, result: 'duplicate', receivedAt, duplicateOfScanId: ticket.entryScanId });
      }
      const g = this.gates.get(rec.gateId);
      if (!g || g.status !== 'open' || (g.capacity != null && g.inside >= g.capacity)) return this.recordRejected({ ...rec, result: 'gate_full', receivedAt });
      Object.assign(ticket, { state: 'inside', enteredAt: rec.scannedAt, entryGateId: rec.gateId, entryScanId: rec.scanId });
      g.inside++; g.entries++;
    } else {
      if (ticket.state !== 'inside') return this.recordRejected({ ...rec, result: 'not_admitted', receivedAt });
      Object.assign(ticket, { state: 'left', exitedAt: rec.scannedAt });
      const g = this.gates.get(ticket.entryGateId ?? rec.gateId); if (g) g.inside--;
    }
    return this.recordRejected({ ...rec, result: 'accepted', receivedAt });
  }
  async headcount(eventId: string) {
    const gates = await this.listGates(eventId);
    const entries = gates.reduce((n, g) => n + g.entries, 0), inside = gates.reduce((n, g) => n + g.inside, 0);
    return { eventId, inside, totalEntries: entries, totalExits: entries - inside, byGate: gates.map((g) => ({ gateId: g.gateId, inside: g.inside, capacity: g.capacity })), asOf: new Date().toISOString() };
  }
  asStore() { return this as unknown as GateFlowStore; }
}
