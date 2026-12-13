import { randomUUID } from 'node:crypto';
import { GateFlowStore, sha256Hex } from '../../../src/shared/aws/store';
import type { DeviceItem, EventItem, GateItem, ScanRecord, TicketItem } from '../../../src/shared/aws/store';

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

  async createEvent(e: Omit<EventItem, 'eventId' | 'createdAt' | 'status' | 'version'>) {
    const item: EventItem = { ...e, eventId: randomUUID(), createdAt: new Date().toISOString(), status: 'draft', version: 1 };
    this.events.set(item.eventId, item);
    return item;
  }
  async getEvent(id: string) { return this.events.get(id) ?? null; }
  async createGate(eventId: string, g: { name: string; capacity: number | null }) {
    if (!this.events.has(eventId)) throw new Error('event missing');
    const item: GateItem = { gateId: randomUUID(), eventId, name: g.name, capacity: g.capacity, status: 'open', inside: 0, entries: 0 };
    this.gates.set(item.gateId, item);
    return item;
  }
  async listGates(eventId: string) { return [...this.gates.values()].filter((g) => g.eventId === eventId); }
  async getGateEventId(gateId: string) { return this.gates.get(gateId)?.eventId ?? null; }
  async getGate(eventId: string, gateId: string) { const g = this.gates.get(gateId); return g && g.eventId === eventId ? g : null; }

  async addParticipant(eventId: string, p: { email: string; name: string; expiresAt: string }) {
    const key = `${eventId}|${sha256Hex(p.email)}`;
    if (this.emails.has(key)) return null;
    this.emails.add(key);
    const t: TicketItem = { ticketId: randomUUID(), eventId, email: p.email, name: p.name, state: 'issued', expiresAt: p.expiresAt, emailStatus: 'pending' };
    this.tickets.set(t.ticketId, t);
    return t;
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

  async getScan(eventId: string, scanId: string) { const s = this.scans.get(scanId); return s && s.eventId === eventId ? s : null; }
  async recordRejected(rec: ScanRecord) { if (!this.scans.has(rec.scanId)) this.scans.set(rec.scanId, rec); return this.scans.get(rec.scanId)!; }
  async admit(rec: Omit<ScanRecord, 'result' | 'receivedAt'> & { ticketId: string }) {
    const existing = await this.getScan(rec.eventId, rec.scanId);
    if (existing) return existing;
    const receivedAt = new Date().toISOString();
    const ticket = await this.getTicket(rec.eventId, rec.ticketId);
    if (!ticket) return this.recordRejected({ ...rec, result: 'unknown_ticket', receivedAt });
    const entry = rec.direction === 'entry';
    if (entry) {
      if (ticket.state !== 'issued') return this.recordRejected({ ...rec, result: 'duplicate', receivedAt, duplicateOfScanId: ticket.entryScanId });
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
