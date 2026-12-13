import { randomUUID } from 'node:crypto';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { ORGANIZER_VERIFICATION_STATUSES } from '../types';

/**
 * Organizer profiles and follows, in the same single table as the gate flow (see store.ts).
 *
 *  ORG#<o>    META              profile + followerCount (ADDed in the same transaction as every follow/unfollow)
 *  ORGS       <o>               index of all organizers (list endpoint; no GSI needed at campus scale)
 *  SLUG#<s>   META              slug uniqueness marker
 *  USER#<u>   ORGOWN#<o>        organizers owned by a user
 *  ORG#<o>    FOLLOWER#<u>      follower + notification preferences       (never stores an email address)
 *  USER#<u>   FOLLOWING#<o>     the same follow seen from the student side (preferences kept in sync by transaction)
 *  ORG#<o>    FEVT#<iso>#<u>#gain|loss gained/lost follower events for the 30-day stats (TTL 45 days)
 *  ORG#<o>    LOGOUP#<id>       a logo upload that was handed out (TTL)
 *  ORG#<o>    EVENT#<e>         event shown on the public page (written when the event is created)
 *  ORGVERIFY  <verificationId>  verification requests; the admin queue is this partition
 */
export type VerificationStatus = (typeof ORGANIZER_VERIFICATION_STATUSES)[number];
export interface OrganizerItem {
  id: string; slug: string; name: string; description: string; ownerSub: string; societyInfo?: { department?: string; facultyAdvisor?: string };
  logoKey: string | null; verificationStatus: VerificationStatus; followerCount: number; createdAt: string;
}
export interface FollowItem { organizerId: string; userId: string; displayName: string; followedAt: string; notifyEmail: boolean; notifyInApp: boolean }
export interface LogoUploadItem { uploadId: string; organizerId: string; key: string; contentType: string; sizeBytes: number }
export interface OrganizerEventItem { eventId: string; title: string; startsAt: string | null; endsAt: string | null; venueName: string | null }
export interface VerificationItem {
  id: string; organizerId: string; organizerName: string; submittedAt: string; requestedBy: string; status: 'pending' | 'approved' | 'rejected';
  note?: string; evidenceUploadId?: string; decidedAt?: string; decidedBy?: string; decisionNote?: string;
}

const org = (o: string) => `ORG#${o}`;
const usr = (u: string) => `USER#${u}`;
const FEVT_TTL_SECONDS = 45 * 86_400;
const isCancelled = (e: unknown): e is TransactionCanceledException => e instanceof TransactionCanceledException;
const failed = (e: TransactionCanceledException, i: number) => e.CancellationReasons?.[i]?.Code === 'ConditionalCheckFailed';

export class OrganizerStore {
  constructor(private readonly db: DynamoDBDocumentClient, private readonly table: string) {}

  private async get<T>(PK: string, SK: string): Promise<T | null> {
    const r = await this.db.send(new GetCommand({ TableName: this.table, Key: { PK, SK }, ConsistentRead: true }));
    return (r.Item as T | undefined) ?? null;
  }
  private async query<T>(PK: string, skCondition: string, values: Record<string, unknown>): Promise<T[]> {
    const out: T[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const r = await this.db.send(new QueryCommand({
        TableName: this.table, ConsistentRead: true, ExclusiveStartKey,
        KeyConditionExpression: `PK = :pk AND ${skCondition}`, ExpressionAttributeValues: { ':pk': PK, ...values },
      }));
      out.push(...((r.Items ?? []) as T[]));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }
  private prefix<T>(PK: string, p: string) { return this.query<T>(PK, 'begins_with(SK, :p)', { ':p': p }); }

  // ---- profiles
  /** null when the slug is taken. */
  async create(o: Pick<OrganizerItem, 'slug' | 'name' | 'description' | 'societyInfo' | 'ownerSub'>): Promise<OrganizerItem | null> {
    const item: OrganizerItem = { ...o, id: randomUUID(), logoKey: null, verificationStatus: 'unverified', followerCount: 0, createdAt: new Date().toISOString() };
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName: this.table, Item: { PK: org(item.id), SK: 'META', ...item }, ConditionExpression: 'attribute_not_exists(PK)' } },
        { Put: { TableName: this.table, Item: { PK: `SLUG#${item.slug}`, SK: 'META', organizerId: item.id }, ConditionExpression: 'attribute_not_exists(PK)' } },
        { Put: { TableName: this.table, Item: { PK: 'ORGS', SK: item.id } } },
        { Put: { TableName: this.table, Item: { PK: usr(o.ownerSub), SK: `ORGOWN#${item.id}`, organizerId: item.id } } },
      ] }));
      return item;
    } catch (e) {
      if (isCancelled(e) && failed(e, 1)) return null;
      throw e;
    }
  }
  getOrganizer(id: string) { return this.get<OrganizerItem>(org(id), 'META').then((o) => (o ? { ...o, followerCount: o.followerCount ?? 0 } : null)); }
  async getMany(ids: string[]): Promise<OrganizerItem[]> {
    return (await Promise.all(ids.map((id) => this.getOrganizer(id)))).filter((o): o is OrganizerItem => !!o);
  }
  /** shortcut: reads every organizer on each call; add a GSI or paging once there are more than a few hundred. */
  async listAll(): Promise<OrganizerItem[]> { return this.getMany((await this.query<{ SK: string }>('ORGS', 'SK >= :z', { ':z': '0' })).map((i) => i.SK)); }
  async listOwned(sub: string): Promise<OrganizerItem[]> {
    return this.getMany((await this.prefix<{ organizerId: string }>(usr(sub), 'ORGOWN#')).map((i) => i.organizerId));
  }
  async update(id: string, patch: Partial<Pick<OrganizerItem, 'name' | 'description' | 'societyInfo' | 'logoKey'>>): Promise<OrganizerItem | null> {
    const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
    if (!entries.length) return this.getOrganizer(id);
    try {
      const r = await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { PK: org(id), SK: 'META' }, ReturnValues: 'ALL_NEW', ConditionExpression: 'attribute_exists(PK)',
        UpdateExpression: `SET ${entries.map(([k]) => `#${k} = :${k}`).join(', ')}`,
        ExpressionAttributeNames: Object.fromEntries(entries.map(([k]) => [`#${k}`, k])),
        ExpressionAttributeValues: Object.fromEntries(entries.map(([k, v]) => [`:${k}`, v])),
      }));
      return r.Attributes as OrganizerItem;
    } catch (e) {
      if (e instanceof Error && e.name === 'ConditionalCheckFailedException') return null;
      throw e;
    }
  }

  async putLogoUpload(u: LogoUploadItem, ttlEpoch: number) {
    await this.db.send(new PutCommand({ TableName: this.table, Item: { PK: org(u.organizerId), SK: `LOGOUP#${u.uploadId}`, ...u, ttl: ttlEpoch } }));
  }
  getLogoUpload(organizerId: string, uploadId: string) { return this.get<LogoUploadItem>(org(organizerId), `LOGOUP#${uploadId}`); }

  // ---- follows
  /** `missing` when the organizer does not exist. A repeat follow returns the stored follow and changes nothing. */
  async follow(organizerId: string, u: { userId: string; displayName: string }, at: string): Promise<{ follow: FollowItem; created: boolean } | 'missing'> {
    const f: FollowItem = { organizerId, userId: u.userId, displayName: u.displayName, followedAt: at, notifyEmail: true, notifyInApp: true };
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName: this.table, Item: { PK: org(organizerId), SK: `FOLLOWER#${u.userId}`, ...f }, ConditionExpression: 'attribute_not_exists(PK)' } },
        { Put: { TableName: this.table, Item: { PK: usr(u.userId), SK: `FOLLOWING#${organizerId}`, ...f } } },
        { Update: { TableName: this.table, Key: { PK: org(organizerId), SK: 'META' }, ConditionExpression: 'attribute_exists(PK)', UpdateExpression: 'ADD followerCount :one', ExpressionAttributeValues: { ':one': 1 } } },
        { Put: { TableName: this.table, Item: { PK: org(organizerId), SK: `FEVT#${at}#${u.userId}#gain`, kind: 'gain', ttl: Math.floor(Date.parse(at) / 1000) + FEVT_TTL_SECONDS } } },
      ] }));
      return { follow: f, created: true };
    } catch (e) {
      if (!isCancelled(e)) throw e;
      if (failed(e, 2)) return 'missing';
      const existing = await this.getFollow(organizerId, u.userId);
      if (failed(e, 0) && existing) return { follow: existing, created: false };
      throw e;
    }
  }
  getFollow(organizerId: string, userId: string) { return this.get<FollowItem>(org(organizerId), `FOLLOWER#${userId}`); }
  async unfollow(organizerId: string, userId: string, at: string): Promise<{ removed: boolean }> {
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Delete: { TableName: this.table, Key: { PK: org(organizerId), SK: `FOLLOWER#${userId}` }, ConditionExpression: 'attribute_exists(PK)' } },
        { Delete: { TableName: this.table, Key: { PK: usr(userId), SK: `FOLLOWING#${organizerId}` } } },
        { Update: { TableName: this.table, Key: { PK: org(organizerId), SK: 'META' }, UpdateExpression: 'ADD followerCount :minus', ExpressionAttributeValues: { ':minus': -1 } } },
        { Put: { TableName: this.table, Item: { PK: org(organizerId), SK: `FEVT#${at}#${userId}#loss`, kind: 'loss', ttl: Math.floor(Date.parse(at) / 1000) + FEVT_TTL_SECONDS } } },
      ] }));
      return { removed: true };
    } catch (e) {
      if (isCancelled(e) && failed(e, 0)) return { removed: false }; // not following (or a concurrent unfollow won)
      throw e;
    }
  }
  async setPreferences(organizerId: string, userId: string, p: { notifyEmail?: boolean; notifyInApp?: boolean }): Promise<FollowItem | null> {
    const current = await this.getFollow(organizerId, userId);
    if (!current) return null;
    const next: FollowItem = { ...current, ...(p.notifyEmail === undefined ? {} : { notifyEmail: p.notifyEmail }), ...(p.notifyInApp === undefined ? {} : { notifyInApp: p.notifyInApp }) };
    const upd = (PK: string, SK: string) => ({ Update: {
      TableName: this.table, Key: { PK, SK }, ConditionExpression: 'attribute_exists(PK)',
      UpdateExpression: 'SET notifyEmail = :e, notifyInApp = :i', ExpressionAttributeValues: { ':e': next.notifyEmail, ':i': next.notifyInApp },
    } });
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [upd(org(organizerId), `FOLLOWER#${userId}`), upd(usr(userId), `FOLLOWING#${organizerId}`)] }));
      return next;
    } catch (e) {
      if (isCancelled(e)) return null; // unfollowed in the meantime
      throw e;
    }
  }
  listFollowers(organizerId: string) { return this.prefix<FollowItem>(org(organizerId), 'FOLLOWER#'); }
  listFollowing(userId: string) { return this.prefix<FollowItem>(usr(userId), 'FOLLOWING#'); }
  async followerEvents(organizerId: string, sinceIso: string): Promise<{ gained: number; lost: number }> {
    const rows = await this.query<{ kind: 'gain' | 'loss' }>(org(organizerId), 'SK BETWEEN :a AND :b', { ':a': `FEVT#${sinceIso}`, ':b': 'FEVT#￿' });
    return { gained: rows.filter((r) => r.kind === 'gain').length, lost: rows.filter((r) => r.kind === 'loss').length };
  }

  // ---- public event page
  async indexEvent(organizerId: string, e: OrganizerEventItem) {
    await this.db.send(new PutCommand({ TableName: this.table, Item: { PK: org(organizerId), SK: `EVENT#${e.eventId}`, ...e } }));
  }
  listIndexedEvents(organizerId: string) { return this.prefix<OrganizerEventItem>(org(organizerId), 'EVENT#'); }

  // ---- verification
  /** The request and the profile status change together, so a profile is `pending` exactly when a pending request exists. */
  async requestVerification(o: OrganizerItem, r: { requestedBy: string; note?: string; evidenceUploadId?: string }, at: string): Promise<'created' | 'already_pending' | 'verified'> {
    if (o.verificationStatus === 'verified') return 'verified';
    if (o.verificationStatus === 'pending') return 'already_pending';
    const v: VerificationItem = { id: randomUUID(), organizerId: o.id, organizerName: o.name, submittedAt: at, requestedBy: r.requestedBy, status: 'pending', note: r.note, evidenceUploadId: r.evidenceUploadId };
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName: this.table, Item: { PK: 'ORGVERIFY', SK: v.id, ...v } } },
        { Update: { TableName: this.table, Key: { PK: org(o.id), SK: 'META' }, ConditionExpression: '#v IN (:u, :r)', UpdateExpression: 'SET #v = :p',
          ExpressionAttributeNames: { '#v': 'verificationStatus' }, ExpressionAttributeValues: { ':u': 'unverified', ':r': 'rejected', ':p': 'pending' } } },
      ] }));
      return 'created';
    } catch (e) {
      if (isCancelled(e) && failed(e, 1)) return 'already_pending'; // a concurrent request or decision got there first
      throw e;
    }
  }
  async listPendingVerifications() { return (await this.query<VerificationItem>('ORGVERIFY', 'SK >= :z', { ':z': '0' })).filter((v) => v.status === 'pending'); }
  /** Only the verification status, and only for a pending request: the conditions are the lock. */
  async decideVerification(id: string, d: { approve: boolean; by: string; note?: string; at: string }): Promise<'ok' | 'unknown' | 'already_decided'> {
    const v = await this.get<VerificationItem>('ORGVERIFY', id);
    if (!v) return 'unknown';
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Update: { TableName: this.table, Key: { PK: 'ORGVERIFY', SK: id }, ConditionExpression: '#s = :pending', UpdateExpression: 'SET #s = :s, decidedAt = :at, decidedBy = :by, decisionNote = :n',
          ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':pending': 'pending', ':s': d.approve ? 'approved' : 'rejected', ':at': d.at, ':by': d.by, ':n': d.note ?? null } } },
        { Update: { TableName: this.table, Key: { PK: org(v.organizerId), SK: 'META' }, ConditionExpression: '#v = :pending', UpdateExpression: 'SET #v = :to',
          ExpressionAttributeNames: { '#v': 'verificationStatus' }, ExpressionAttributeValues: { ':pending': 'pending', ':to': d.approve ? 'verified' : 'rejected' } } },
      ] }));
      return 'ok';
    } catch (e) {
      if (isCancelled(e)) return 'already_decided';
      throw e;
    }
  }
}
