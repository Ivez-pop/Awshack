import { createHash, randomUUID } from 'node:crypto';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { SCAN_RESULTS } from '@cep/types';

/**
 * Single-table design for the gate flow. Every item has PK/SK (strings).
 *
 *  EVENT#<e>  META              event (ownerSub = Cognito sub of the creator)
 *  EVENT#<e>  GATE#<g>          gate + live counters (inside, entries)
 *  GATE#<g>   META              pointer gate -> event (lets ownership resolve a gate id alone)
 *  EVENT#<e>  TICKET#<t>        participant + ticket + attendance state (issued | inside | left)
 *  EVENT#<e>  EMAIL#<sha256>    uniqueness marker: one ticket per email per event
 *  EVENT#<e>  SCAN#<scanId>     every scan attempt, keyed by the client-generated id (idempotency key)
 *  EVENT#<e>  CONFLICT#<id>     offline double-entry conflicts
 *  ENROLL#<h> META              one-time device enrolment code (hash)
 *  DEVTOKEN#<h> META            device credential (hash) -> device/event/gate
 */
export type ScanResult = (typeof SCAN_RESULTS)[number];
export type Direction = 'entry' | 'exit';

export interface EventItem {
  eventId: string; ownerSub: string; title: string; description: string; category: string;
  venueName: string | null; capacity: number | null; createdAt: string; status: string; version: number;
}
export interface GateItem { gateId: string; eventId: string; name: string; capacity: number | null; status: 'open' | 'closed'; inside: number; entries: number }
export interface TicketItem {
  ticketId: string; eventId: string; email: string; name: string; state: 'issued' | 'inside' | 'left';
  expiresAt: string; emailStatus: 'pending' | 'sent' | 'failed'; enteredAt?: string; exitedAt?: string; entryGateId?: string; entryScanId?: string;
}
export interface ScanRecord {
  scanId: string; eventId: string; gateId: string; deviceId: string; ticketId: string | null; direction: Direction;
  method: 'qr_online' | 'qr_offline'; result: ScanResult; scannedAt: string; receivedAt: string; localResult?: string;
  duplicateOfScanId?: string; conflictId?: string;
}
export interface DeviceItem { deviceId: string; eventId: string; gateId: string; name: string; publicKey: string; status: 'active' | 'revoked' }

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
    await this.db.send(new PutCommand({ TableName: this.table, Item: { PK: ev(item.eventId), SK: 'META', ...item }, ConditionExpression: 'attribute_not_exists(PK)' }));
    return item;
  }
  getEvent(eventId: string) { return this.get<EventItem>(ev(eventId), 'META'); }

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

  // ---- participants and tickets
  /** Creates the ticket only if this email has none for the event. Returns null for a duplicate. */
  async addParticipant(eventId: string, p: { email: string; name: string; expiresAt: string }): Promise<TicketItem | null> {
    const t: TicketItem = { ticketId: randomUUID(), eventId, email: p.email, name: p.name, state: 'issued', expiresAt: p.expiresAt, emailStatus: 'pending' };
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName: this.table, Item: { PK: ev(eventId), SK: `EMAIL#${sha256Hex(p.email)}`, ticketId: t.ticketId }, ConditionExpression: 'attribute_not_exists(PK)' } },
        { Put: { TableName: this.table, Item: { PK: ev(eventId), SK: `TICKET#${t.ticketId}`, ...t } } },
      ] }));
      return t;
    } catch (e) {
      if (e instanceof TransactionCanceledException && e.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') return null;
      throw e;
    }
  }
  getTicket(eventId: string, ticketId: string) { return this.get<TicketItem>(ev(eventId), `TICKET#${ticketId}`); }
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
    ] }));
    return item;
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
    await this.putScan(rec);
    return (await this.getScan(rec.eventId, rec.scanId)) ?? rec;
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
          ConditionExpression: '#s = :issued',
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
        const conflictId = rec.method === 'qr_offline' ? await this.putConflict(rec.eventId, rec.ticketId, [fresh.entryScanId, rec.scanId]) : undefined;
        return this.recordRejected({ ...rec, result: 'duplicate', receivedAt, duplicateOfScanId: fresh.entryScanId, conflictId });
      }
      if (codes[1] === 'ConditionalCheckFailed') return this.recordRejected({ ...rec, result: 'gate_full', receivedAt });
      throw e;
    }
  }

  private async putConflict(eventId: string, ticketId: string, scanIds: (string | undefined)[]): Promise<string> {
    const id = randomUUID();
    await this.db.send(new PutCommand({ TableName: this.table, Item: { PK: ev(eventId), SK: `CONFLICT#${id}`, id, eventId, ticketId, kind: 'offline_double_entry', status: 'open', scanIds: scanIds.filter(Boolean), detectedAt: new Date().toISOString() } }));
    return id;
  }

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
