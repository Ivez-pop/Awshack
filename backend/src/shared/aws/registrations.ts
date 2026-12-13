import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';
import type { EventItem, TicketItem } from './store';
import { sha256Hex } from './store';

/**
 * Registrations, waitlist and self-registered tickets, in the same single table as GateFlowStore.
 *
 *  EVENT#<e>  REG#<userSub>             the registration; its key is the uniqueness lock (one live registration per user per event)
 *  REG#<id>   META                      pointer registration -> event + user (routes address registrations by id)
 *  USER#<u>   REG#<e>                   "my registrations" index
 *  EVENT#<e>  WAIT#<ms>#<regId>         waitlist in promotion order (key order = join order)
 *  EVENT#<e>  EMAIL#<sha256>            shared with CSV import: one ticket per email per event, held from registration until cancel
 *  EVENT#<e>  META                      `registered` (seats taken) and `waitJoins` counters
 *
 * Capacity is enforced by a conditional ADD on the event's counter inside the same transaction that writes the registration and ticket.
 */
export interface RegItem {
  registrationId: string; eventId: string; userId: string; email: string; name: string;
  status: 'confirmed' | 'waitlisted' | 'cancelled'; createdAt: string; ticketId: string | null; waitKey: string | null; cancelledAt?: string;
}
export type NewTicket = Omit<TicketItem, 'ticketId' | 'eventId' | 'email' | 'name' | 'state' | 'emailStatus'>;
export type RegisterResult =
  | { kind: 'confirmed'; reg: RegItem; ticket: TicketItem }
  | { kind: 'waitlisted'; reg: RegItem }
  | { kind: 'existing'; reg: RegItem }
  | { kind: 'email_taken' };
export type CancelResult =
  | { kind: 'cancelled'; reg: RegItem; promoted: { reg: RegItem; ticket: TicketItem } | null }
  | { kind: 'attended' };

const ev = (e: string) => `EVENT#${e}`;
const MAX_ATTEMPTS = 5;
const failed = (e: TransactionCanceledException) => (e.CancellationReasons ?? []).map((r) => r.Code === 'ConditionalCheckFailed');

export class RegistrationStore {
  constructor(private readonly db: DynamoDBDocumentClient, private readonly table: string) {}

  private async get<T>(PK: string, SK: string): Promise<T | null> {
    const r = await this.db.send(new GetCommand({ TableName: this.table, Key: { PK, SK }, ConsistentRead: true }));
    return (r.Item as T | undefined) ?? null;
  }
  private async query<T>(PK: string, prefix: string, Limit?: number): Promise<T[]> {
    const r = await this.db.send(new QueryCommand({
      TableName: this.table, ConsistentRead: true, Limit,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :p)', ExpressionAttributeValues: { ':pk': PK, ':p': prefix },
    }));
    return (r.Items ?? []) as T[];
  }

  async getById(registrationId: string): Promise<RegItem | null> {
    const p = await this.get<{ eventId: string; userId: string }>(`REG#${registrationId}`, 'META');
    return p ? this.get<RegItem>(ev(p.eventId), `REG#${p.userId}`) : null;
  }
  /** Registrations of a user, newest first. */
  async listMine(userId: string): Promise<RegItem[]> {
    const idx = await this.query<{ eventId: string }>(`USER#${userId}`, 'REG#');
    const regs = await Promise.all(idx.map((i) => this.get<RegItem>(ev(i.eventId), `REG#${userId}`)));
    return regs.filter((r): r is RegItem => !!r).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  /** 1-based place in the waitlist, or null when not waiting. */
  async waitlistPosition(reg: RegItem): Promise<number | null> {
    if (reg.status !== 'waitlisted' || !reg.waitKey) return null;
    const keys = (await this.query<{ SK: string }>(ev(reg.eventId), 'WAIT#')).map((w) => w.SK);
    const i = keys.indexOf(reg.waitKey);
    return i < 0 ? null : i + 1;
  }
  getTicket(eventId: string, ticketId: string) { return this.get<TicketItem>(ev(eventId), `TICKET#${ticketId}`); }

  async setQrToken(eventId: string, ticketId: string, qrToken: string) {
    await this.db.send(new UpdateCommand({ TableName: this.table, Key: { PK: ev(eventId), SK: `TICKET#${ticketId}` }, UpdateExpression: 'SET qrToken = if_not_exists(qrToken, :t)', ExpressionAttributeValues: { ':t': qrToken } }));
  }
  async setHomeGate(eventId: string, ticketId: string, gateId: string) {
    await this.db.send(new UpdateCommand({ TableName: this.table, Key: { PK: ev(eventId), SK: `TICKET#${ticketId}` }, UpdateExpression: 'SET homeGateId = if_not_exists(homeGateId, :g)', ExpressionAttributeValues: { ':g': gateId } }));
  }

  private ticketItems(eventId: string, t: TicketItem) {
    const TableName = this.table;
    return [
      { Put: { TableName, Item: { PK: ev(eventId), SK: `TICKET#${t.ticketId}`, ...t } } },
      { Put: { TableName, Item: { PK: `TICKET#${t.ticketId}`, SK: 'META', eventId } } }, // lets ownership resolve a ticket id alone
    ];
  }
  private mkTicket(reg: RegItem, nt: NewTicket): TicketItem {
    return { ticketId: randomUUID(), eventId: reg.eventId, email: reg.email, name: reg.name, state: 'issued', emailStatus: 'pending', registrationId: reg.registrationId, userId: reg.userId, ...nt };
  }

  /**
   * Confirms if a seat is free, else joins the waitlist; both are one transaction. A second call by the same user returns the live registration.
   * Retries when the answer changes under us (a seat frees between the two attempts).
   */
  async register(a: { event: EventItem; userId: string; email: string; name: string; at: Date; ticket: NewTicket }): Promise<RegisterResult> {
    const { event: e, userId } = a;
    const TableName = this.table;
    const eventKey = { PK: ev(e.eventId), SK: 'META' };
    const emailKey = { PK: ev(e.eventId), SK: `EMAIL#${sha256Hex(a.email)}` };
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const regId = randomUUID();
      const base: RegItem = { registrationId: regId, eventId: e.eventId, userId, email: a.email, name: a.name, status: 'confirmed', createdAt: a.at.toISOString(), ticketId: null, waitKey: null };
      const common = (reg: RegItem) => [
        { Put: { TableName, Item: { PK: ev(e.eventId), SK: `REG#${userId}`, ...reg }, ConditionExpression: 'attribute_not_exists(PK) OR #s = :cancelled', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':cancelled': 'cancelled' } } },
        { Put: { TableName, Item: { PK: `REG#${regId}`, SK: 'META', eventId: e.eventId, userId } } },
        { Put: { TableName, Item: { PK: `USER#${userId}`, SK: `REG#${e.eventId}`, registrationId: regId, eventId: e.eventId } } },
        { Put: { TableName, Item: { ...emailKey, registrationId: regId }, ConditionExpression: 'attribute_not_exists(PK)' } },
      ];
      const names = { '#s': 'status', '#cap': 'capacity', '#reg': 'registered' };
      const dup = async (): Promise<RegisterResult | null> => {
        const ex = await this.get<RegItem>(ev(e.eventId), `REG#${userId}`);
        return ex && ex.status !== 'cancelled' ? { kind: 'existing', reg: ex } : null;
      };

      const reg: RegItem = { ...base, ticketId: null };
      const ticket = this.mkTicket(reg, a.ticket);
      const confirmed: RegItem = { ...reg, ticketId: ticket.ticketId };
      try {
        await this.db.send(new TransactWriteCommand({ TransactItems: [
          { Update: { TableName, Key: eventKey, ConditionExpression: '#s = :pub AND (attribute_not_exists(#cap) OR #cap = :null OR attribute_not_exists(#reg) OR #reg < #cap)', UpdateExpression: 'ADD #reg :one', ExpressionAttributeNames: names, ExpressionAttributeValues: { ':pub': 'published', ':null': null, ':one': 1 } } },
          ...common(confirmed), ...this.ticketItems(e.eventId, ticket),
        ] }));
        return { kind: 'confirmed', reg: confirmed, ticket };
      } catch (err) {
        if (!(err instanceof TransactionCanceledException)) throw err;
        const f = failed(err);
        if (f[1]) { const d = await dup(); if (d) return d; continue; }
        if (f[4]) return { kind: 'email_taken' };
        if (!f[0]) throw err;
      }

      // No seat: join the waitlist, but only while the event is still full (otherwise loop and take the seat).
      const waitKey = `WAIT#${String(a.at.getTime()).padStart(15, '0')}#${regId}`;
      const waiting: RegItem = { ...base, status: 'waitlisted', waitKey };
      try {
        await this.db.send(new TransactWriteCommand({ TransactItems: [
          { Update: { TableName, Key: eventKey, ConditionExpression: '#s = :pub AND attribute_exists(#reg) AND #cap <> :null AND #reg >= #cap', UpdateExpression: 'ADD waitJoins :one', ExpressionAttributeNames: names, ExpressionAttributeValues: { ':pub': 'published', ':null': null, ':one': 1 } } },
          ...common(waiting),
          { Put: { TableName, Item: { PK: ev(e.eventId), SK: waitKey, registrationId: regId, userId } } },
        ] }));
        return { kind: 'waitlisted', reg: waiting };
      } catch (err) {
        if (!(err instanceof TransactionCanceledException)) throw err;
        const f = failed(err);
        if (f[1]) { const d = await dup(); if (d) return d; continue; }
        if (f[4]) return { kind: 'email_taken' };
        if (!f[0]) throw err;
      }
    }
    throw new Error('registration contention: retry');
  }

  /**
   * Cancels a registration. A confirmed one also revokes its ticket (the `revoked` flag that online scans and the offline snapshot read)
   * and either hands the seat to the head of the waitlist or returns it to the counter, all in one transaction.
   * Refuses when the holder already entered. Idempotent: cancelling a cancelled registration returns it unchanged.
   */
  async cancel(registrationId: string, by: string, at: Date, nextTicket: () => NewTicket): Promise<CancelResult | null> {
    const TableName = this.table;
    const now = at.toISOString();
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const reg = await this.getById(registrationId);
      if (!reg) return null;
      if (reg.status === 'cancelled') return { kind: 'cancelled', reg, promoted: null };
      const regKey = { PK: ev(reg.eventId), SK: `REG#${reg.userId}` };
      const cancelReg = (from: string) => ({ Update: { TableName, Key: regKey, ConditionExpression: '#s = :from', UpdateExpression: 'SET #s = :c, cancelledAt = :at', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':from': from, ':c': 'cancelled', ':at': now } } });
      const freeEmail = { Delete: { TableName, Key: { PK: ev(reg.eventId), SK: `EMAIL#${sha256Hex(reg.email)}` } } };
      try {
        if (reg.status === 'waitlisted') {
          await this.db.send(new TransactWriteCommand({ TransactItems: [cancelReg('waitlisted'), { Delete: { TableName, Key: { PK: ev(reg.eventId), SK: reg.waitKey! } } }, freeEmail] }));
          return { kind: 'cancelled', reg: { ...reg, status: 'cancelled', cancelledAt: now }, promoted: null };
        }
        const event = await this.get<EventItem>(ev(reg.eventId), 'META');
        const head = (await this.query<{ SK: string; registrationId: string; userId: string }>(ev(reg.eventId), 'WAIT#', 1))[0];
        const revoke = { Update: {
          TableName, Key: { PK: ev(reg.eventId), SK: `TICKET#${reg.ticketId}` },
          ConditionExpression: 'attribute_exists(PK) AND #state = :issued',
          UpdateExpression: 'SET revoked = :t, revokedAt = if_not_exists(revokedAt, :at), revokedReason = if_not_exists(revokedReason, :why), revokedBy = if_not_exists(revokedBy, :by)',
          ExpressionAttributeNames: { '#state': 'state' }, ExpressionAttributeValues: { ':issued': 'issued', ':t': true, ':at': now, ':why': 'registration cancelled', ':by': by },
        } };
        const items: unknown[] = [cancelReg('confirmed'), revoke, freeEmail];
        let promoted: { reg: RegItem; ticket: TicketItem } | null = null;
        if (head) {
          const w = await this.get<RegItem>(ev(reg.eventId), `REG#${head.userId}`);
          if (!w || w.status !== 'waitlisted') continue; // stale head: someone else just changed it
          const ticket = this.mkTicket(w, nextTicket());
          promoted = { reg: { ...w, status: 'confirmed', ticketId: ticket.ticketId, waitKey: null }, ticket };
          items.push(
            { Update: { TableName, Key: { PK: ev(reg.eventId), SK: `REG#${head.userId}` }, ConditionExpression: '#s = :w', UpdateExpression: 'SET #s = :c, ticketId = :t REMOVE waitKey', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':w': 'waitlisted', ':c': 'confirmed', ':t': ticket.ticketId } } },
            { Delete: { TableName, Key: { PK: ev(reg.eventId), SK: head.SK }, ConditionExpression: 'attribute_exists(PK)' } },
            ...this.ticketItems(reg.eventId, ticket),
          );
        } else {
          // Nobody waiting when we looked: free the seat only if nobody has joined since (waitJoins only ever grows).
          const seen = event?.waitJoins ?? 0;
          items.push({ Update: { TableName, Key: { PK: ev(reg.eventId), SK: 'META' }, ConditionExpression: seen === 0 ? 'attribute_not_exists(waitJoins) OR waitJoins = :seen' : 'waitJoins = :seen', UpdateExpression: 'ADD registered :minus', ExpressionAttributeValues: { ':seen': seen, ':minus': -1 } } });
        }
        await this.db.send(new TransactWriteCommand({ TransactItems: items as never }));
        return { kind: 'cancelled', reg: { ...reg, status: 'cancelled', cancelledAt: now }, promoted };
      } catch (err) {
        if (!(err instanceof TransactionCanceledException)) throw err;
        const f = failed(err);
        if (reg.status === 'confirmed' && f[1]) {
          const t = await this.getTicket(reg.eventId, reg.ticketId!);
          if (t && t.state !== 'issued') return { kind: 'attended' };
        }
        if (!f.some(Boolean)) throw err;
      }
    }
    throw new Error('cancellation contention: retry');
  }
}
