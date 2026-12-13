import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, PutCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';
import { AppError } from '../errors';
import type { AUDIT_CATEGORIES, REPORT_STATUSES, REPORT_TARGET_TYPES } from '../types';

/**
 * Administration data, in the same single table as GateFlowStore. Every admin write is ONE transaction that also puts the audit
 * entry, so an action cannot happen without its audit record (or the reverse). Audit items are only ever Put, never updated.
 *
 *  ADMIN        VERIFY#<requestId>           organizer verification request (queue + history)
 *  VERIFY#<id>  META                         pointer request -> its ADMIN sort key and user
 *  USER#<u>     VERIFICATION                 latest verification state of a user (dedupes requests)
 *  ADMIN        APPROVAL#<eventId>           event waiting for approval (deleted when decided)
 *  USER#<u>     SUSPENSION                   present while suspended; read on every authenticated request
 *  ADMIN        REPORT#<createdAt>#<id>      report or complaint (key order = time order)
 *  REPORT#<id>  META                         pointer report -> its ADMIN sort key
 *  ADMIN        AUDIT#<at>#<id>              append-only audit entry
 *
 * shortcut: queues and audit share one partition (ADMIN). Fine for campus volumes; shard by month before audit grows past ~1 MB/s of writes.
 */
export type VerificationStatus = 'pending' | 'verified' | 'rejected';
export interface VerificationItem { id: string; userId: string; name: string; note?: string; status: VerificationStatus; submittedAt: string; decidedAt?: string; decidedBy?: string; decisionNote?: string }
export interface ApprovalItem { eventId: string; title: string; submittedAt: string }
export interface SuspensionItem { userId: string; reason: string; until: string | null; by: string; at: string }
export interface ReportItem {
  id: string; reporterId: string; targetType: (typeof REPORT_TARGET_TYPES)[number]; targetId: string; reason: string;
  status: (typeof REPORT_STATUSES)[number]; createdAt: string; resolvedAt?: string; resolvedBy?: string; resolutionNote?: string;
}
export interface AuditItem {
  id: string; category: (typeof AUDIT_CATEGORIES)[number]; action: string; actorUserId: string | null; targetType: string | null; targetId: string | null;
  createdAt: string; metadata?: Record<string, unknown>;
}
export type NewAudit = Omit<AuditItem, 'id' | 'category' | 'createdAt' | 'actorUserId'> & { actorUserId: string; at: string };

export interface Page<T> { items: T[]; nextCursor: string | null }

const ADMIN = 'ADMIN';
const isCancelled = (e: unknown): e is TransactionCanceledException => e instanceof TransactionCanceledException;

export class AdminStore {
  constructor(private readonly db: DynamoDBDocumentClient, private readonly table: string) {}

  private async get<T>(PK: string, SK: string): Promise<T | null> {
    const r = await this.db.send(new GetCommand({ TableName: this.table, Key: { PK, SK }, ConsistentRead: true }));
    return (r.Item as T | undefined) ?? null;
  }

  private audit(a: NewAudit) {
    const id = randomUUID();
    const item: AuditItem = { id, category: 'admin', action: a.action, actorUserId: a.actorUserId, targetType: a.targetType, targetId: a.targetId, createdAt: a.at, ...(a.metadata ? { metadata: a.metadata } : {}) };
    return { Put: { TableName: this.table, Item: { PK: ADMIN, SK: `AUDIT#${a.at}#${id}`, ...item }, ConditionExpression: 'attribute_not_exists(PK)' } };
  }

  /** Audit-only record for actions whose effect lives outside this table (Cognito group changes). */
  async recordAudit(a: NewAudit) { await this.db.send(new PutCommand(this.audit(a).Put)); }

  /** The cursor is a DynamoDB key supplied by the client, so it is only accepted if it points inside the partition and prefix being listed. */
  private async page<T>(PK: string, prefix: string, o: { limit: number; cursor?: string; newestFirst?: boolean; filter?: (i: T) => boolean; from?: string; to?: string }): Promise<Page<T>> {
    let start: Record<string, unknown> | undefined;
    if (o.cursor) {
      try { start = JSON.parse(Buffer.from(o.cursor, 'base64url').toString()) as Record<string, unknown>; } catch { start = undefined; }
      if (!start || start.PK !== PK || typeof start.SK !== 'string' || !start.SK.startsWith(prefix) || Object.keys(start).length !== 2) throw new AppError('VALIDATION_FAILED', 'Invalid cursor.');
    }
    const items: T[] = [];
    let last: Record<string, unknown> | undefined = start;
    for (;;) {
      const r = await this.db.send(new QueryCommand({
        TableName: this.table, ConsistentRead: true, ScanIndexForward: !o.newestFirst, ExclusiveStartKey: last, Limit: o.limit - items.length,
        ...(o.from || o.to
          ? { KeyConditionExpression: 'PK = :pk AND SK BETWEEN :lo AND :hi', ExpressionAttributeValues: { ':pk': PK, ':lo': `${prefix}${o.from ?? ''}`, ':hi': `${prefix}${o.to ?? '￿'}￿` } }
          : { KeyConditionExpression: 'PK = :pk AND begins_with(SK, :p)', ExpressionAttributeValues: { ':pk': PK, ':p': prefix } }),
      }));
      for (const i of (r.Items ?? []) as T[]) if (!o.filter || o.filter(i)) items.push(i);
      last = r.LastEvaluatedKey;
      if (!last) return { items, nextCursor: null };
      if (items.length >= o.limit) return { items, nextCursor: Buffer.from(JSON.stringify({ PK: last.PK, SK: last.SK })).toString('base64url') };
    }
  }

  // ---- suspension (read by the auth provider on every request)
  async isSuspended(userId: string, nowIso: string): Promise<boolean> {
    const s = await this.get<SuspensionItem>(`USER#${userId}`, 'SUSPENSION');
    return !!s && (!s.until || s.until > nowIso);
  }
  async suspend(s: Omit<SuspensionItem, 'by' | 'at'> & { by: string; at: string }) {
    await this.db.send(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName: this.table, Item: { PK: `USER#${s.userId}`, SK: 'SUSPENSION', ...s } } },
      this.audit({ actorUserId: s.by, at: s.at, action: 'user.suspended', targetType: 'user', targetId: s.userId, metadata: { reason: s.reason, until: s.until } }),
    ] }));
  }
  /** false if the user was not suspended (nothing is audited then). */
  async liftSuspension(userId: string, by: string, at: string): Promise<boolean> {
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Delete: { TableName: this.table, Key: { PK: `USER#${userId}`, SK: 'SUSPENSION' }, ConditionExpression: 'attribute_exists(PK)' } },
        this.audit({ actorUserId: by, at, action: 'user.suspension_lifted', targetType: 'user', targetId: userId }),
      ] }));
      return true;
    } catch (e) {
      if (isCancelled(e) && e.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') return false;
      throw e;
    }
  }

  // ---- organizer verification
  /** One open request per user; a rejected user may ask again, a verified one may not. Returns null if already pending or verified. */
  async requestVerification(v: Omit<VerificationItem, 'status'>): Promise<VerificationItem | null> {
    const item: VerificationItem = { ...v, status: 'pending' };
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName: this.table, Item: { PK: `USER#${v.userId}`, SK: 'VERIFICATION', status: 'pending', requestId: v.id }, ConditionExpression: 'attribute_not_exists(PK) OR #s = :rejected', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':rejected': 'rejected' } } },
        { Put: { TableName: this.table, Item: { PK: ADMIN, SK: `VERIFY#${v.id}`, ...item } } },
        { Put: { TableName: this.table, Item: { PK: `VERIFY#${v.id}`, SK: 'META', userId: v.userId } } },
      ] }));
      return item;
    } catch (e) {
      if (isCancelled(e) && e.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') return null;
      throw e;
    }
  }
  listPendingVerifications(o: { limit: number; cursor?: string }) { return this.page<VerificationItem>(ADMIN, 'VERIFY#', { ...o, filter: (i) => i.status === 'pending' }); }
  /** 'missing' = unknown id, 'decided' = already approved or rejected (the conditional update is the lock). */
  async decideVerification(id: string, d: { decision: 'approve' | 'reject'; note?: string; by: string; at: string }): Promise<{ userId: string } | 'missing' | 'decided'> {
    const ptr = await this.get<{ userId: string }>(`VERIFY#${id}`, 'META');
    if (!ptr) return 'missing';
    const status = d.decision === 'approve' ? 'verified' : 'rejected';
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Update: { TableName: this.table, Key: { PK: ADMIN, SK: `VERIFY#${id}` }, ConditionExpression: '#s = :pending', UpdateExpression: 'SET #s = :st, decidedAt = :at, decidedBy = :by, decisionNote = :n',
          ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':pending': 'pending', ':st': status, ':at': d.at, ':by': d.by, ':n': d.note ?? null } } },
        { Update: { TableName: this.table, Key: { PK: `USER#${ptr.userId}`, SK: 'VERIFICATION' }, UpdateExpression: 'SET #s = :st', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':st': status } } },
        this.audit({ actorUserId: d.by, at: d.at, action: `organizer_verification.${status}`, targetType: 'user', targetId: ptr.userId, metadata: { verificationId: id, note: d.note ?? null } }),
      ] }));
      return { userId: ptr.userId };
    } catch (e) {
      if (isCancelled(e) && e.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') return 'decided';
      throw e;
    }
  }

  // ---- event approval and moderation
  /** draft -> pending_approval, only by the owner, and puts the event in the approval queue. 'conflict' = not a draft; 'missing' = not found or not the owner's. */
  async submitEvent(eventId: string, ownerSub: string, at: string): Promise<{ title: string } | 'missing' | 'conflict'> {
    const e = await this.get<{ ownerSub: string; title: string; status: string }>(`EVENT#${eventId}`, 'META');
    if (!e || e.ownerSub !== ownerSub) return 'missing';
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Update: { TableName: this.table, Key: { PK: `EVENT#${eventId}`, SK: 'META' }, ConditionExpression: '#s = :draft AND ownerSub = :o', UpdateExpression: 'SET #s = :p ADD version :one',
          ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':draft': 'draft', ':p': 'pending_approval', ':o': ownerSub, ':one': 1 } } },
        { Put: { TableName: this.table, Item: { PK: ADMIN, SK: `APPROVAL#${eventId}`, eventId, title: e.title, submittedAt: at } } },
      ] }));
      return { title: e.title };
    } catch (err) {
      if (isCancelled(err) && err.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') return 'conflict';
      throw err;
    }
  }
  listPendingApprovals(o: { limit: number; cursor?: string }) { return this.page<ApprovalItem>(ADMIN, 'APPROVAL#', o); }
  /** pending_approval -> approved | rejected. */
  async decideEvent(eventId: string, d: { decision: 'approve' | 'reject'; note?: string; by: string; at: string }): Promise<'ok' | 'missing' | 'conflict'> {
    if (!(await this.get(`EVENT#${eventId}`, 'META'))) return 'missing';
    const status = d.decision === 'approve' ? 'approved' : 'rejected';
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Update: { TableName: this.table, Key: { PK: `EVENT#${eventId}`, SK: 'META' }, ConditionExpression: '#s = :p', UpdateExpression: 'SET #s = :st, reviewNote = :n ADD version :one',
          ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':p': 'pending_approval', ':st': status, ':n': d.note ?? null, ':one': 1 } } },
        { Delete: { TableName: this.table, Key: { PK: ADMIN, SK: `APPROVAL#${eventId}` } } },
        this.audit({ actorUserId: d.by, at: d.at, action: `event.${status}`, targetType: 'event', targetId: eventId, metadata: { note: d.note ?? null } }),
      ] }));
      return 'ok';
    } catch (e) {
      if (isCancelled(e) && e.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') return 'conflict';
      throw e;
    }
  }
  /** published -> rejected (unpublish: sticky, the owner cannot republish it) | cancelled. */
  async moderateEvent(eventId: string, m: { action: 'unpublish' | 'cancel'; reason: string; by: string; at: string }): Promise<'ok' | 'missing' | 'conflict'> {
    if (!(await this.get(`EVENT#${eventId}`, 'META'))) return 'missing';
    const status = m.action === 'unpublish' ? 'rejected' : 'cancelled';
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Update: { TableName: this.table, Key: { PK: `EVENT#${eventId}`, SK: 'META' }, ConditionExpression: '#s = :pub', UpdateExpression: 'SET #s = :st, moderationReason = :r ADD version :one',
          ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':pub': 'published', ':st': status, ':r': m.reason, ':one': 1 } } },
        this.audit({ actorUserId: m.by, at: m.at, action: `event.${m.action}`, targetType: 'event', targetId: eventId, metadata: { reason: m.reason } }),
      ] }));
      return 'ok';
    } catch (e) {
      if (isCancelled(e) && e.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') return 'conflict';
      throw e;
    }
  }

  // ---- reports and complaints
  async createReport(r: Pick<ReportItem, 'reporterId' | 'targetType' | 'targetId' | 'reason'> & { at: string }): Promise<ReportItem> {
    const item: ReportItem = { id: randomUUID(), reporterId: r.reporterId, targetType: r.targetType, targetId: r.targetId, reason: r.reason, status: 'open', createdAt: r.at };
    const SK = `REPORT#${r.at}#${item.id}`;
    await this.db.send(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName: this.table, Item: { PK: ADMIN, SK, ...item } } },
      { Put: { TableName: this.table, Item: { PK: `REPORT#${item.id}`, SK: 'META', sk: SK } } },
    ] }));
    return item;
  }
  listReports(o: { limit: number; cursor?: string; status?: ReportItem['status'] }) {
    return this.page<ReportItem>(ADMIN, 'REPORT#', { limit: o.limit, cursor: o.cursor, newestFirst: true, filter: o.status ? (i) => i.status === o.status : undefined });
  }
  async resolveReport(id: string, r: { resolution: 'resolved' | 'dismissed'; note?: string; by: string; at: string }): Promise<ReportItem | 'missing' | 'conflict'> {
    const ptr = await this.get<{ sk: string }>(`REPORT#${id}`, 'META');
    if (!ptr) return 'missing';
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Update: { TableName: this.table, Key: { PK: ADMIN, SK: ptr.sk }, ConditionExpression: '#s = :open', UpdateExpression: 'SET #s = :st, resolvedAt = :at, resolvedBy = :by, resolutionNote = :n',
          ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':open': 'open', ':st': r.resolution, ':at': r.at, ':by': r.by, ':n': r.note ?? null } } },
        this.audit({ actorUserId: r.by, at: r.at, action: `report.${r.resolution}`, targetType: 'report', targetId: id, metadata: { note: r.note ?? null } }),
      ] }));
    } catch (e) {
      if (isCancelled(e) && e.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') return 'conflict';
      throw e;
    }
    return (await this.get<ReportItem>(ADMIN, ptr.sk))!;
  }

  // ---- audit log (read only)
  listAudit(o: { limit: number; cursor?: string; category?: AuditItem['category']; actorId?: string; from?: string; to?: string }) {
    return this.page<AuditItem>(ADMIN, 'AUDIT#', {
      limit: o.limit, cursor: o.cursor, newestFirst: true, from: o.from, to: o.to,
      filter: (i) => (!o.category || i.category === o.category) && (!o.actorId || i.actorUserId === o.actorId),
    });
  }
}
