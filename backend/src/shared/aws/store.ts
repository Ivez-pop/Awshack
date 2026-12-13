import { createHash, randomUUID } from 'node:crypto';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { CONFLICT_KINDS, CONFLICT_STATUSES, SCAN_RESULTS } from '../types';

/**
 * Single-table design for the gate flow. Every item has PK/SK (strings).
 *
 *  EVENT#<e>  META              event (ownerSub = Cognito sub of the creator); GSI1 (GSI1PK 'EVENTS', GSI1SK createdAt) lists every event
 *  EVENT#<e>  GATE#<g>          gate + live counters (inside, entries)
 *  GATE#<g>   META              pointer gate -> event (lets ownership resolve a gate id alone)
 *  EVENT#<e>  VOL#<g>#<u>         volunteer <u> (Cognito sub) assigned to gate <g>
 *  EVENT#<e>  CERT#<t>          attendance certificate for ticket <t>; copies at CERTCODE#<code> META (public lookup) and USER#<u> CERT#<e> ("my certificates")
 *  EVENT#<e>  TICKET#<t>        participant + ticket + attendance state (issued | inside | left)
 *  EVENT#<e>  EMAIL#<sha256>    uniqueness marker: one ticket per email per event
 *  EVENT#<e>  SCAN#<scanId>     every scan attempt, keyed by the client-generated id (idempotency key)
 *  EVENT#<e>  CONFLICT#<id>     offline double-entry conflicts
 *  ENROLL#<h> META              one-time device enrolment code (hash)
 *  DEVTOKEN#<h> META            device credential (hash) -> device/event/gate
 *  DEVICE#<d> META              pointer device -> event + credential hash (ownership and revocation)
 */
export type ScanResult = (typeof SCAN_RESULTS)[number];
export type Direction = 'entry' | 'exit';

export interface EventItem {
  eventId: string; ownerSub: string; title: string; description: string; category: string;
  venueName: string | null; capacity: number | null; createdAt: string; status: string; version: number;
  /** Registration window; absent on events created before registration existed (= always open while published). */
  registrationOpensAt?: string | null; registrationClosesAt?: string | null;
  /** Confirmed registrations (seats taken) and waitlist joins. Written only by RegistrationStore, inside its transactions. */
  registered?: number; waitJoins?: number;
  venueAddress?: string | null; eligibility?: EventEligibility | null;
  /** Derived from the schedule (earliest start, latest end). */
  startsAt?: string | null; endsAt?: string | null;
  schedule?: ScheduleEntry[]; ticketTypes?: TicketTypeEntry[];
  /** S3 object keys in POSTER_BUCKET. */
  posterKey?: string | null; bannerKey?: string | null;
  cancelReason?: string;
  /** Organizer profile (ORG#<o>) the event belongs to; absent = shown under its creator's user id. */
  organizerId?: string;
  /** Faculty (Cognito subs) who may read this event's attendance reports. */
  facultyIds?: string[];
}
export interface EventEligibility { departments?: string[]; yearsOfStudy?: number[]; notes?: string }
export interface ScheduleEntry { title: string; startsAt: string; endsAt: string; venue?: string }
export interface TicketTypeEntry { id: string; name: string; capacity: number; priceMinor: number; eligibility?: EventEligibility }
/** Fields an organiser may edit with `updateEvent`. */
export type EventPatch = Partial<Pick<EventItem, 'title' | 'description' | 'category' | 'venueName' | 'venueAddress' | 'capacity' | 'registrationOpensAt'
  | 'registrationClosesAt' | 'eligibility' | 'schedule' | 'ticketTypes' | 'startsAt' | 'endsAt' | 'posterKey' | 'bannerKey' | 'facultyIds' | 'organizerId'>>;
/** Statuses in which an event can no longer change. */
export const FINAL_EVENT_STATUSES = ['cancelled', 'completed'];
/** `ticketTypeIds` absent or empty = the gate admits every ticket type. */
export interface GateItem { gateId: string; eventId: string; name: string; capacity: number | null; status: 'open' | 'closed'; inside: number; entries: number; ticketTypeIds?: string[] }
/** Public-safe by construction: no email, no ticket id beyond the holder's own record. */
export interface CertificateItem { certId: string; eventId: string; ticketId: string; userId: string; holderName: string; eventTitle: string; verificationCode: string; issuedAt: string }
export interface TicketItem {
  ticketId: string; eventId: string; email: string; name: string; state: 'issued' | 'inside' | 'left';
  expiresAt: string; emailStatus: 'pending' | 'sent' | 'failed'; enteredAt?: string; exitedAt?: string; entryGateId?: string; entryScanId?: string;
  /** Set once by revokeTicket. A revoked ticket cannot enter; leaving is still recorded so the headcount stays true. */
  revoked?: boolean; revokedAt?: string; revokedReason?: string; revokedBy?: string;
  /** Self-registered tickets only (see RegistrationStore). */
  registrationId?: string; userId?: string; homeGateId?: string | null; qrToken?: string;
  /** Self-registered tickets of an event with ticket types; absent = the implicit general type. */
  ticketTypeId?: string;
}
export interface ScanRecord {
  scanId: string; eventId: string; gateId: string; deviceId: string | null; ticketId: string | null; direction: Direction;
  method: 'qr_online' | 'qr_offline' | 'manual'; result: ScanResult; scannedAt: string; receivedAt: string; localResult?: string;
  duplicateOfScanId?: string; conflictId?: string;
  /** Manual entries only: why the organiser overrode the scanner, and who (verified token sub). */
  reason?: string; actorSub?: string;
}
export type ConflictKind = (typeof CONFLICT_KINDS)[number];
export interface ConflictItem {
  id: string; eventId: string; ticketId: string | null; kind: ConflictKind; status: (typeof CONFLICT_STATUSES)[number]; scanIds: string[]; detectedAt: string;
  resolvedAt?: string; resolvedBy?: string; note?: string;
}
export interface DeviceItem { deviceId: string; eventId: string; gateId: string; name: string; publicKey: string; status: 'active' | 'revoked' }

/**
 * A conflict means the device and the server disagree about something the phone already acted on: it admitted a person
 * the server will not (or counts twice). A phone that itself said "duplicate" or rejected the scan knew; nothing to review.
 */
export function conflictKindFor(rec: ScanRecord): ConflictKind | null {
  if (rec.method !== 'qr_offline') return null;
  if (rec.result === 'duplicate') return rec.localResult === 'duplicate' ? null : 'offline_double_entry';
  if (rec.localResult !== 'accepted') return null;
  return ({ wrong_gate: 'wrong_gate', gate_full: 'headcount_mismatch', revoked: 'revoked_ticket', expired: 'expired_ticket' } as Partial<Record<ScanResult, ConflictKind>>)[rec.result] ?? null;
}

export const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');
const ev = (e: string) => `EVENT#${e}`;
const isCondFail = (e: unknown) => e instanceof Error && e.name === 'ConditionalCheckFailedException';

export class GateFlowStore {
  constructor(private readonly db: DynamoDBDocumentClient, private readonly table: string) {}

  private async get<T>(PK: string, SK: string): Promise<T | null> {
    const r = await this.db.send(new GetCommand({ TableName: this.table, Key: { PK, SK }, ConsistentRead: true }));
    return (r.Item as T | undefined) ?? null;
  }
  private async queryPrefix<T>(PK: string, prefix: string): Promise<T[]> {
    const out: T[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const r = await this.db.send(new QueryCommand({
        TableName: this.table, ConsistentRead: true, ExclusiveStartKey,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :p)', ExpressionAttributeValues: { ':pk': PK, ':p': prefix },
      }));
      out.push(...((r.Items ?? []) as T[]));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }

  // ---- events and gates
  async createEvent(e: Omit<EventItem, 'eventId' | 'createdAt' | 'status' | 'version'>): Promise<EventItem> {
    const item: EventItem = { ...e, eventId: randomUUID(), createdAt: new Date().toISOString(), status: 'draft', version: 1 };
    await this.db.send(new PutCommand({
      TableName: this.table, Item: { PK: ev(item.eventId), SK: 'META', GSI1PK: 'EVENTS', GSI1SK: `${item.createdAt}#${item.eventId}`, ...item }, ConditionExpression: 'attribute_not_exists(PK)',
    }));
    return item;
  }
  getEvent(eventId: string) { return this.get<EventItem>(ev(eventId), 'META'); }
  /** Every event, newest first. GSI reads are eventually consistent, so an event created a moment ago may be missing. */
  async listEvents(): Promise<EventItem[]> {
    const out: EventItem[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const r = await this.db.send(new QueryCommand({
        TableName: this.table, IndexName: 'GSI1', ExclusiveStartKey, ScanIndexForward: false,
        KeyConditionExpression: 'GSI1PK = :k', ExpressionAttributeValues: { ':k': 'EVENTS' },
      }));
      out.push(...((r.Items ?? []) as EventItem[]));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }
  /**
   * Applies `patch` and bumps the version. `expectedVersion` (when given) must match the stored version: 'stale' otherwise.
   * 'final' when the event is cancelled or completed, 'missing' when it does not exist.
   */
  async updateEvent(eventId: string, patch: EventPatch, expectedVersion?: number): Promise<EventItem | 'missing' | 'stale' | 'final'> {
    const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
    const names: Record<string, string> = { '#s': 'status' }, values: Record<string, unknown> = { ':one': 1, ':c': 'cancelled', ':d': 'completed' };
    entries.forEach(([k, v], i) => { names[`#f${i}`] = k; values[`:v${i}`] = v; });
    // registration ADDs into typeSold.<typeId>, which needs the map to exist
    if (patch.ticketTypes) { entries.push(['typeSold', null]); names['#ts'] = 'typeSold'; values[':empty'] = {}; }
    let cond = 'attribute_exists(PK) AND NOT #s IN (:c, :d)';
    if (expectedVersion !== undefined) { cond += ' AND version = :ev'; values[':ev'] = expectedVersion; }
    try {
      const out = await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { PK: ev(eventId), SK: 'META' }, ReturnValues: 'ALL_NEW', ConditionExpression: cond,
        UpdateExpression: `${entries.length ? `SET ${entries.map(([k], i) => (k === 'typeSold' ? '#ts = if_not_exists(#ts, :empty)' : `#f${i} = :v${i}`)).join(', ')} ` : ''}ADD version :one`,
        ExpressionAttributeNames: names, ExpressionAttributeValues: values,
      }));
      return out.Attributes as EventItem;
    } catch (e) {
      if (!isCondFail(e)) throw e;
      const current = await this.getEvent(eventId);
      if (!current) return 'missing';
      return FINAL_EVENT_STATUSES.includes(current.status) ? 'final' : 'stale';
    }
  }
  /** published -> cancelled (EVENT_TRANSITIONS). 'conflict' from any other status. */
  async cancelEvent(eventId: string, reason: string): Promise<EventItem | 'missing' | 'conflict'> {
    try {
      const out = await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { PK: ev(eventId), SK: 'META' }, ReturnValues: 'ALL_NEW',
        ConditionExpression: 'attribute_exists(PK) AND #s = :pub', UpdateExpression: 'SET #s = :c, cancelReason = :r ADD version :one',
        ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':pub': 'published', ':c': 'cancelled', ':r': reason, ':one': 1 },
      }));
      return out.Attributes as EventItem;
    } catch (e) {
      if (!isCondFail(e)) throw e;
      return (await this.getEvent(eventId)) ? 'conflict' : 'missing';
    }
  }
  /** approved -> published, once. Publishing a published event changes nothing. Null if the event does not exist. */
  async publishEvent(eventId: string): Promise<{ event: EventItem; changed: boolean } | null> {
    try {
      const out = await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { PK: ev(eventId), SK: 'META' }, ReturnValues: 'ALL_NEW',
        ConditionExpression: 'attribute_exists(PK) AND #s = :approved',
        UpdateExpression: 'SET #s = :pub ADD version :one',
        ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':approved': 'approved', ':pub': 'published', ':one': 1 },
      }));
      return { event: out.Attributes as EventItem, changed: true };
    } catch (e) {
      if (!isCondFail(e)) throw e;
      const current = await this.getEvent(eventId);
      return current ? { event: current, changed: false } : null;
    }
  }

  async createGate(eventId: string, g: { name: string; capacity: number | null }): Promise<GateItem> {
    const item: GateItem = { gateId: randomUUID(), eventId, name: g.name, capacity: g.capacity, status: 'open', inside: 0, entries: 0 };
    await this.db.send(new TransactWriteCommand({ TransactItems: [
      { ConditionCheck: { TableName: this.table, Key: { PK: ev(eventId), SK: 'META' }, ConditionExpression: 'attribute_exists(PK)' } },
      { Put: { TableName: this.table, Item: { PK: ev(eventId), SK: `GATE#${item.gateId}`, ...item } } },
      { Put: { TableName: this.table, Item: { PK: `GATE#${item.gateId}`, SK: 'META', eventId } } },
    ] }));
    return item;
  }
  listGates(eventId: string) { return this.queryPrefix<GateItem>(ev(eventId), 'GATE#'); }
  async getGateEventId(gateId: string): Promise<string | null> { return (await this.get<{ eventId: string }>(`GATE#${gateId}`, 'META'))?.eventId ?? null; }
  getGate(eventId: string, gateId: string) { return this.get<GateItem>(ev(eventId), `GATE#${gateId}`); }
  /**
   * Name, capacity and status. A capacity below the people currently inside is refused ('below_inside'), because the admit condition
   * `inside < capacity` would otherwise silently stop admitting while the headcount stays over the limit. Null if the gate does not exist.
   */
  async updateGate(eventId: string, gateId: string, p: { name?: string; capacity?: number; status?: 'open' | 'closed' }): Promise<GateItem | 'below_inside' | null> {
    const sets: string[] = [], names: Record<string, string> = {}, values: Record<string, unknown> = {};
    if (p.name !== undefined) { sets.push('#n = :n'); names['#n'] = 'name'; values[':n'] = p.name; }
    if (p.capacity !== undefined) { sets.push('#c = :c'); names['#c'] = 'capacity'; values[':c'] = p.capacity; }
    if (p.status !== undefined) { sets.push('#s = :s'); names['#s'] = 'status'; values[':s'] = p.status; }
    if (!sets.length) return this.getGate(eventId, gateId);
    try {
      const out = await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { PK: ev(eventId), SK: `GATE#${gateId}` }, ReturnValues: 'ALL_NEW',
        ConditionExpression: p.capacity !== undefined ? 'attribute_exists(PK) AND inside <= :c' : 'attribute_exists(PK)',
        UpdateExpression: `SET ${sets.join(', ')}`, ExpressionAttributeNames: names, ExpressionAttributeValues: values,
      }));
      return out.Attributes as GateItem;
    } catch (e) {
      if (!isCondFail(e)) throw e;
      return (await this.getGate(eventId, gateId)) ? 'below_inside' : null;
    }
  }
  /** Replaces the allocation. An empty list lifts the restriction. Null if the gate does not exist. */
  async setGateTicketTypes(eventId: string, gateId: string, ids: string[]): Promise<GateItem | null> {
    try {
      const out = await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { PK: ev(eventId), SK: `GATE#${gateId}` }, ReturnValues: 'ALL_NEW', ConditionExpression: 'attribute_exists(PK)',
        UpdateExpression: 'SET ticketTypeIds = :ids', ExpressionAttributeValues: { ':ids': [...new Set(ids)] },
      }));
      return out.Attributes as GateItem;
    } catch (e) {
      if (isCondFail(e)) return null;
      throw e;
    }
  }

  // ---- volunteers: one item per (gate, user), so assigning and removing are single idempotent writes
  async assignVolunteer(eventId: string, gateId: string, userId: string, by: string, at: string) {
    await this.db.send(new PutCommand({ TableName: this.table, Item: { PK: ev(eventId), SK: `VOL#${gateId}#${userId}`, gateId, userId, assignedBy: by, assignedAt: at } }));
  }
  async unassignVolunteer(eventId: string, gateId: string, userId: string) {
    await this.db.send(new DeleteCommand({ TableName: this.table, Key: { PK: ev(eventId), SK: `VOL#${gateId}#${userId}` } }));
  }
  listVolunteers(eventId: string) { return this.queryPrefix<{ gateId: string; userId: string }>(ev(eventId), 'VOL#'); }
  async isVolunteerAssigned(eventId: string, gateId: string, userId: string) { return !!(await this.get(ev(eventId), `VOL#${gateId}#${userId}`)); }

  // ---- certificates
  /** Once per ticket. Returns false when the ticket already has one (re-issuing never changes a code that was already handed out). */
  async issueCertificate(c: CertificateItem): Promise<boolean> {
    const TableName = this.table;
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName, Item: { PK: ev(c.eventId), SK: `CERT#${c.ticketId}`, ...c }, ConditionExpression: 'attribute_not_exists(PK)' } },
        { Put: { TableName, Item: { PK: `CERTCODE#${c.verificationCode}`, SK: 'META', ...c }, ConditionExpression: 'attribute_not_exists(PK)' } },
        { Put: { TableName, Item: { PK: `USER#${c.userId}`, SK: `CERT#${c.eventId}`, ...c } } },
      ] }));
      return true;
    } catch (e) {
      if (e instanceof TransactionCanceledException && e.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') return false;
      throw e;
    }
  }
  getCertificateByCode(code: string) { return this.get<CertificateItem>(`CERTCODE#${code}`, 'META'); }
  listUserCertificates(userId: string) { return this.queryPrefix<CertificateItem>(`USER#${userId}`, 'CERT#'); }

  // ---- participants and tickets
  /** Creates the ticket only if this email has none for the event. Returns null for a duplicate. */
  async addParticipant(eventId: string, p: { email: string; name: string; expiresAt: string }): Promise<TicketItem | null> {
    const t: TicketItem = { ticketId: randomUUID(), eventId, email: p.email, name: p.name, state: 'issued', expiresAt: p.expiresAt, emailStatus: 'pending' };
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName: this.table, Item: { PK: ev(eventId), SK: `EMAIL#${sha256Hex(p.email)}`, ticketId: t.ticketId }, ConditionExpression: 'attribute_not_exists(PK)' } },
        { Put: { TableName: this.table, Item: { PK: ev(eventId), SK: `TICKET#${t.ticketId}`, ...t } } },
        { Put: { TableName: this.table, Item: { PK: `TICKET#${t.ticketId}`, SK: 'META', eventId } } }, // lets ownership resolve a ticket id alone
      ] }));
      return t;
    } catch (e) {
      if (e instanceof TransactionCanceledException && e.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') return null;
      throw e;
    }
  }
  getTicket(eventId: string, ticketId: string) { return this.get<TicketItem>(ev(eventId), `TICKET#${ticketId}`); }
  /** null for tickets issued before ticket pointers existed: those cannot be revoked through the API. */
  async getTicketEventId(ticketId: string): Promise<string | null> { return (await this.get<{ eventId: string }>(`TICKET#${ticketId}`, 'META'))?.eventId ?? null; }
  /** Marks the ticket revoked, once. Revoking again changes nothing and returns the stored ticket. Null if the ticket does not exist. */
  async revokeTicket(eventId: string, ticketId: string, r: { reason: string; by: string; at: string }): Promise<{ ticket: TicketItem; changed: boolean } | null> {
    try {
      const out = await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { PK: ev(eventId), SK: `TICKET#${ticketId}` }, ReturnValues: 'ALL_NEW',
        ConditionExpression: 'attribute_exists(PK) AND attribute_not_exists(revoked)',
        UpdateExpression: 'SET revoked = :t, revokedAt = :at, revokedReason = :why, revokedBy = :by',
        ExpressionAttributeValues: { ':t': true, ':at': r.at, ':why': r.reason, ':by': r.by },
      }));
      return { ticket: out.Attributes as TicketItem, changed: true };
    } catch (e) {
      if (!isCondFail(e)) throw e;
      const current = await this.getTicket(eventId, ticketId);
      return current ? { ticket: current, changed: false } : null;
    }
  }
  listTickets(eventId: string) { return this.queryPrefix<TicketItem>(ev(eventId), 'TICKET#'); }
  async setEmailStatus(eventId: string, ticketId: string, status: 'sent' | 'failed') {
    await this.db.send(new UpdateCommand({
      TableName: this.table, Key: { PK: ev(eventId), SK: `TICKET#${ticketId}` },
      UpdateExpression: 'SET emailStatus = :s', ExpressionAttributeValues: { ':s': status },
    }));
  }

  // ---- devices
  async createEnrollmentCode(codeHash: string, eventId: string, gateId: string, expiresAtEpoch: number) {
    await this.db.send(new PutCommand({ TableName: this.table, Item: { PK: `ENROLL#${codeHash}`, SK: 'META', eventId, gateId, expiresAtEpoch, used: false, ttl: expiresAtEpoch + 3600 }, ConditionExpression: 'attribute_not_exists(PK)' }));
  }
  /** Single-use: the conditional update is the lock. */
  async consumeEnrollmentCode(codeHash: string, nowEpoch: number): Promise<{ eventId: string; gateId: string } | null> {
    try {
      const r = await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { PK: `ENROLL#${codeHash}`, SK: 'META' }, ReturnValues: 'ALL_NEW',
        ConditionExpression: 'attribute_exists(PK) AND used = :f AND expiresAtEpoch > :now',
        UpdateExpression: 'SET used = :t', ExpressionAttributeValues: { ':f': false, ':t': true, ':now': nowEpoch },
      }));
      return { eventId: r.Attributes!.eventId as string, gateId: r.Attributes!.gateId as string };
    } catch (e) {
      if (isCondFail(e)) return null;
      throw e;
    }
  }
  async createDevice(d: Omit<DeviceItem, 'deviceId' | 'status'>, tokenHash: string): Promise<DeviceItem> {
    const item: DeviceItem = { ...d, deviceId: randomUUID(), status: 'active' };
    await this.db.send(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName: this.table, Item: { PK: ev(d.eventId), SK: `DEVICE#${item.deviceId}`, ...item } } },
      { Put: { TableName: this.table, Item: { PK: `DEVTOKEN#${tokenHash}`, SK: 'META', deviceId: item.deviceId, eventId: d.eventId, gateId: d.gateId, status: 'active' }, ConditionExpression: 'attribute_not_exists(PK)' } },
      { Put: { TableName: this.table, Item: { PK: `DEVICE#${item.deviceId}`, SK: 'META', eventId: d.eventId, tokenHash } } },
    ] }));
    return item;
  }
  async getDeviceEventId(deviceId: string): Promise<string | null> { return (await this.get<{ eventId: string }>(`DEVICE#${deviceId}`, 'META'))?.eventId ?? null; }
  listDevices(eventId: string) { return this.queryPrefix<DeviceItem>(ev(eventId), 'DEVICE#'); }
  /** Marks the device and its credential revoked; the next request with that credential is unauthenticated. False if unknown. */
  async revokeDevice(deviceId: string): Promise<boolean> {
    const ptr = await this.get<{ eventId: string; tokenHash: string }>(`DEVICE#${deviceId}`, 'META');
    if (!ptr) return false;
    const set = { UpdateExpression: 'SET #s = :r', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':r': 'revoked' } };
    await this.db.send(new TransactWriteCommand({ TransactItems: [
      { Update: { TableName: this.table, Key: { PK: ev(ptr.eventId), SK: `DEVICE#${deviceId}` }, ...set } },
      { Update: { TableName: this.table, Key: { PK: `DEVTOKEN#${ptr.tokenHash}`, SK: 'META' }, ...set } },
    ] }));
    return true;
  }
  findDeviceByTokenHash(h: string) { return this.get<{ deviceId: string; eventId: string; gateId: string; status: string }>(`DEVTOKEN#${h}`, 'META'); }

  // ---- scans
  getScan(eventId: string, scanId: string) { return this.get<ScanRecord>(ev(eventId), `SCAN#${scanId}`); }

  private async putScan(rec: ScanRecord) {
    try {
      await this.db.send(new PutCommand({ TableName: this.table, Item: { PK: ev(rec.eventId), SK: `SCAN#${rec.scanId}`, ...rec }, ConditionExpression: 'attribute_not_exists(PK)' }));
    } catch (e) {
      if (!isCondFail(e)) throw e; // already recorded by a concurrent retry: that record wins
    }
  }

  /** Records a scan that failed before reaching the ticket (bad signature, expired, wrong event ...). Idempotent. */
  async recordRejected(rec: ScanRecord): Promise<ScanRecord> {
    const kind = conflictKindFor(rec);
    const withConflict = kind ? { ...rec, conflictId: await this.putConflict(rec.eventId, rec.ticketId, kind, [rec.duplicateOfScanId, rec.scanId], rec.scanId) } : rec;
    await this.putScan(withConflict);
    return (await this.getScan(rec.eventId, rec.scanId)) ?? withConflict;
  }

  /**
   * Idempotent on rec.scanId. Entry is admitted once per ticket (conditional update on ticket state), and the
   * gate counter, ticket state and scan record change in ONE transaction, so headcount cannot drift.
   */
  async admit(rec: Omit<ScanRecord, 'result' | 'receivedAt'> & { ticketId: string }): Promise<ScanRecord> {
    const existing = await this.getScan(rec.eventId, rec.scanId);
    if (existing) return existing;
    const receivedAt = new Date().toISOString();
    const ticket = await this.getTicket(rec.eventId, rec.ticketId);
    if (!ticket) return this.recordRejected({ ...rec, ticketId: rec.ticketId, result: 'unknown_ticket', receivedAt });

    const TableName = this.table;
    const entry = rec.direction === 'entry';
    const accepted: ScanRecord = { ...rec, result: 'accepted', receivedAt };
    const gateKey = { PK: ev(rec.eventId), SK: `GATE#${entry ? rec.gateId : (ticket.entryGateId ?? rec.gateId)}` };
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Update: entry ? {
          TableName, Key: { PK: ev(rec.eventId), SK: `TICKET#${rec.ticketId}` },
          ConditionExpression: '#s = :issued AND attribute_not_exists(revoked)',
          UpdateExpression: 'SET #s = :inside, enteredAt = :at, entryGateId = :g, entryScanId = :sid',
          ExpressionAttributeNames: { '#s': 'state' },
          ExpressionAttributeValues: { ':issued': 'issued', ':inside': 'inside', ':at': rec.scannedAt, ':g': rec.gateId, ':sid': rec.scanId },
        } : {
          TableName, Key: { PK: ev(rec.eventId), SK: `TICKET#${rec.ticketId}` },
          ConditionExpression: '#s = :inside',
          UpdateExpression: 'SET #s = :left, exitedAt = :at',
          ExpressionAttributeNames: { '#s': 'state' },
          ExpressionAttributeValues: { ':inside': 'inside', ':left': 'left', ':at': rec.scannedAt },
        } },
        { Update: entry ? {
          TableName, Key: gateKey,
          ConditionExpression: 'attribute_exists(PK) AND #st = :open AND (attribute_not_exists(#cap) OR #cap = :null OR inside < #cap)',
          UpdateExpression: 'ADD inside :one, entries :one',
          ExpressionAttributeNames: { '#st': 'status', '#cap': 'capacity' }, ExpressionAttributeValues: { ':one': 1, ':open': 'open', ':null': null },
        } : {
          TableName, Key: gateKey, ConditionExpression: 'attribute_exists(PK)',
          UpdateExpression: 'ADD inside :minus', ExpressionAttributeValues: { ':minus': -1 },
        } },
        { Put: { TableName, Item: { PK: ev(rec.eventId), SK: `SCAN#${rec.scanId}`, ...accepted }, ConditionExpression: 'attribute_not_exists(PK)' } },
      ] }));
      return accepted;
    } catch (e) {
      if (!(e instanceof TransactionCanceledException)) throw e;
      const codes = (e.CancellationReasons ?? []).map((r) => r.Code);
      if (codes[2] === 'ConditionalCheckFailed') return (await this.getScan(rec.eventId, rec.scanId)) ?? accepted; // concurrent retry of the same scan
      if (codes[0] === 'ConditionalCheckFailed') {
        const fresh = (await this.getTicket(rec.eventId, rec.ticketId)) ?? ticket;
        if (!entry) return this.recordRejected({ ...rec, result: 'not_admitted', receivedAt });
        if (fresh.revoked) return this.recordRejected({ ...rec, result: 'revoked', receivedAt });
        return this.recordRejected({ ...rec, result: 'duplicate', receivedAt, duplicateOfScanId: fresh.entryScanId });
      }
      if (codes[1] === 'ConditionalCheckFailed') return this.recordRejected({ ...rec, result: 'gate_full', receivedAt });
      throw e;
    }
  }

  /**
   * The id is the offending scan's id, so a retry after a crash writes the same conflict instead of a second one.
   * A pointer item (CONFLICT#<id> -> event) lets ownership resolve a conflict from its id alone.
   */
  private async putConflict(eventId: string, ticketId: string | null, kind: ConflictKind, scanIds: (string | undefined)[], id: string): Promise<string> {
    const item: ConflictItem = { id, eventId, ticketId, kind, status: 'open', scanIds: scanIds.filter((x): x is string => !!x), detectedAt: new Date().toISOString() };
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName: this.table, Item: { PK: ev(eventId), SK: `CONFLICT#${id}`, ...item }, ConditionExpression: 'attribute_not_exists(PK)' } },
        { Put: { TableName: this.table, Item: { PK: `CONFLICT#${id}`, SK: 'META', eventId } } },
      ] }));
    } catch (e) {
      if (!(e instanceof TransactionCanceledException)) throw e; // already written by an earlier attempt
    }
    return id;
  }

  async listConflicts(eventId: string) { return this.queryPrefix<ConflictItem>(ev(eventId), 'CONFLICT#'); }
  async getConflictEventId(conflictId: string): Promise<string | null> { return (await this.get<{ eventId: string }>(`CONFLICT#${conflictId}`, 'META'))?.eventId ?? null; }
  /** Only an open conflict can be resolved; the conditional update is the lock. Returns the stored conflict (already resolved ones unchanged), or null if unknown. */
  async resolveConflict(eventId: string, id: string, r: { resolution: 'resolved' | 'dismissed'; note?: string; by: string; at: string }): Promise<{ conflict: ConflictItem; changed: boolean } | null> {
    try {
      const out = await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { PK: ev(eventId), SK: `CONFLICT#${id}` }, ReturnValues: 'ALL_NEW',
        ConditionExpression: 'attribute_exists(PK) AND #st = :open',
        UpdateExpression: 'SET #st = :res, resolvedAt = :at, resolvedBy = :by, note = :note',
        ExpressionAttributeNames: { '#st': 'status' },
        ExpressionAttributeValues: { ':open': 'open', ':res': r.resolution, ':at': r.at, ':by': r.by, ':note': r.note ?? null },
      }));
      return { conflict: out.Attributes as ConflictItem, changed: true };
    } catch (e) {
      if (!isCondFail(e)) throw e;
      const current = await this.get<ConflictItem>(ev(eventId), `CONFLICT#${id}`);
      return current ? { conflict: current, changed: false } : null;
    }
  }
  listScans(eventId: string) { return this.queryPrefix<ScanRecord>(ev(eventId), 'SCAN#'); }

  async headcount(eventId: string) {
    const gates = await this.listGates(eventId);
    const entries = gates.reduce((n, g) => n + g.entries, 0);
    const inside = gates.reduce((n, g) => n + g.inside, 0);
    return {
      eventId, inside, totalEntries: entries, totalExits: entries - inside,
      byGate: gates.map((g) => ({ gateId: g.gateId, inside: g.inside, capacity: g.capacity })), asOf: new Date().toISOString(),
    };
  }
}
