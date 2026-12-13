import { randomUUID } from 'node:crypto';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { BatchWriteCommand, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS } from '../types';

/**
 * Event communication, in the same single table as GateFlowStore.
 *
 *  EVENT#<e>  ANN#<at>#<id>        announcement            ANN#<id>  META  -> eventId, sk
 *  USER#<u>   NOTIF#<at>#<id>      in-app notification     NOTIF#<id> META -> userId, sk
 *  USER#<u>   NOTIFPREFS           notification preferences (absent = defaults)
 *  EVENT#<e>  MSG#<at>#<id>        chat message            MSG#<id>  META  -> eventId, sk
 *  EVENT#<e>  MUTE#<u>             chat mute until <until>
 *  EVENT#<e>  Q#<id>               question                Q#<id>    META  -> eventId;  Q#<id> UPVOTE#<u> one upvote per user
 *  EVENT#<e>  POLL#<id>            poll + option counts    POLL#<id> META  -> eventId;  POLL#<id> VOTER#<u> one vote per user
 */
export type Category = (typeof NOTIFICATION_CATEGORIES)[number];
export type Channel = (typeof NOTIFICATION_CHANNELS)[number];
export interface AnnouncementItem { id: string; eventId: string; title: string; body: string; pinned: boolean; createdAt: string; createdBy: string }
export interface NotificationItem { id: string; userId: string; category: Category; title: string; body: string; eventId: string | null; readAt: string | null; createdAt: string }
export interface Preference { category: Category; channel: Channel; enabled: boolean }
export interface MessageItem { id: string; eventId: string; userId: string; displayName: string; body: string; status: 'visible' | 'hidden' | 'deleted'; createdAt: string }
export interface QuestionItem { id: string; eventId: string; askedBy: string; body: string; upvotes: number; answer: string | null; createdAt: string }
export interface PollItem { id: string; eventId: string; question: string; status: 'open' | 'closed'; options: { id: string; label: string; votes: number }[]; createdAt: string }

const ev = (e: string) => `EVENT#${e}`;
const usr = (u: string) => `USER#${u}`;
const isCondFail = (e: unknown) => e instanceof Error && e.name === 'ConditionalCheckFailedException';
const strip = <T>(i: Record<string, unknown>) => { const { PK: _p, SK: _s, ...rest } = i; return rest as T; };

export class NotificationStore {
  constructor(private readonly db: DynamoDBDocumentClient, private readonly table: string) {}

  private async get<T>(PK: string, SK: string): Promise<T | null> {
    const r = await this.db.send(new GetCommand({ TableName: this.table, Key: { PK, SK }, ConsistentRead: true }));
    return r.Item ? strip<T>(r.Item) : null;
  }
  private async prefix<T>(PK: string, p: string, newestFirst = false, Limit?: number): Promise<T[]> {
    const out: T[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const r = await this.db.send(new QueryCommand({
        TableName: this.table, ConsistentRead: true, ExclusiveStartKey, ScanIndexForward: !newestFirst, Limit,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :p)', ExpressionAttributeValues: { ':pk': PK, ':p': p },
      }));
      out.push(...(r.Items ?? []).map((i) => strip<T>(i)));
      ExclusiveStartKey = Limit && out.length >= Limit ? undefined : r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }
  /** Resolves an id-addressed item (ANN#, MSG#, Q#, POLL#) through its pointer. */
  private async byId<T>(kind: string, id: string): Promise<{ item: T; eventId: string; sk: string } | null> {
    const ptr = await this.get<{ eventId: string; sk: string }>(`${kind}#${id}`, 'META');
    if (!ptr) return null;
    const item = await this.get<T>(ev(ptr.eventId), ptr.sk);
    return item ? { item, eventId: ptr.eventId, sk: ptr.sk } : null;
  }
  private async putWithPointer(kind: string, id: string, eventId: string, sk: string, item: object) {
    await this.db.send(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName: this.table, Item: { PK: ev(eventId), SK: sk, ...item } } },
      { Put: { TableName: this.table, Item: { PK: `${kind}#${id}`, SK: 'META', eventId, sk } } },
    ] }));
  }
  private async setField<T>(eventId: string, sk: string, expr: string, values: Record<string, unknown>, names?: Record<string, string>): Promise<T> {
    const r = await this.db.send(new UpdateCommand({ TableName: this.table, Key: { PK: ev(eventId), SK: sk }, UpdateExpression: expr, ExpressionAttributeValues: values, ...(names ? { ExpressionAttributeNames: names } : {}), ReturnValues: 'ALL_NEW' }));
    return strip<T>(r.Attributes!);
  }

  // ---- announcements
  async createAnnouncement(a: Omit<AnnouncementItem, 'id' | 'pinned'>): Promise<AnnouncementItem> {
    const item: AnnouncementItem = { ...a, id: randomUUID(), pinned: false };
    await this.putWithPointer('ANN', item.id, a.eventId, `ANN#${a.createdAt}#${item.id}`, item);
    return item;
  }
  /** Pinned first, then newest first. */
  async listAnnouncements(eventId: string) {
    const all = await this.prefix<AnnouncementItem>(ev(eventId), 'ANN#', true);
    return [...all.filter((a) => a.pinned), ...all.filter((a) => !a.pinned)];
  }
  getAnnouncement(id: string) { return this.byId<AnnouncementItem>('ANN', id); }
  async setPinned(id: string, pinned: boolean) {
    const a = await this.getAnnouncement(id);
    return a ? this.setField<AnnouncementItem>(a.eventId, a.sk, 'SET pinned = :p', { ':p': pinned }) : null;
  }

  // ---- in-app notifications
  async addNotifications(items: Omit<NotificationItem, 'id' | 'readAt'>[]) {
    const rows = items.map((n) => ({ ...n, id: randomUUID(), readAt: null }));
    const puts = rows.flatMap((n) => {
      const sk = `NOTIF#${n.createdAt}#${n.id}`;
      return [{ PutRequest: { Item: { PK: usr(n.userId), SK: sk, ...n } } }, { PutRequest: { Item: { PK: `NOTIF#${n.id}`, SK: 'META', userId: n.userId, sk } } }];
    });
    for (let i = 0; i < puts.length; i += 25) {
      let req: Record<string, unknown[]> = { [this.table]: puts.slice(i, i + 25) };
      for (let attempt = 0; attempt < 5 && Object.keys(req).length; attempt++) {
        const r = await this.db.send(new BatchWriteCommand({ RequestItems: req as never }));
        req = (r.UnprocessedItems ?? {}) as Record<string, unknown[]>;
      }
    }
    return rows;
  }
  listNotifications(userId: string, limit: number) { return this.prefix<NotificationItem>(usr(userId), 'NOTIF#', true, limit); }
  /** False when the notification is not the user's (or does not exist). */
  async markRead(userId: string, id: string, at: string): Promise<boolean> {
    const ptr = await this.get<{ userId: string; sk: string }>(`NOTIF#${id}`, 'META');
    if (!ptr || ptr.userId !== userId) return false;
    // readAt is written once; marking an already-read notification changes nothing
    await this.db.send(new UpdateCommand({ TableName: this.table, Key: { PK: usr(userId), SK: ptr.sk }, UpdateExpression: 'SET readAt = :at', ConditionExpression: 'readAt = :null', ExpressionAttributeValues: { ':at': at, ':null': null } }))
      .catch((e: unknown) => { if (!isCondFail(e)) throw e; });
    return true;
  }
  async markAllRead(userId: string, at: string) {
    const unread = (await this.prefix<NotificationItem>(usr(userId), 'NOTIF#')).filter((n) => !n.readAt);
    await Promise.all(unread.map((n) => this.markRead(userId, n.id, at)));
  }
  async getPreferences(userId: string) { return (await this.get<{ preferences: Preference[] }>(usr(userId), 'NOTIFPREFS'))?.preferences ?? null; }
  async putPreferences(userId: string, preferences: Preference[]) {
    await this.db.send(new PutCommand({ TableName: this.table, Item: { PK: usr(userId), SK: 'NOTIFPREFS', preferences } }));
  }

  // ---- chat
  async postMessage(m: Omit<MessageItem, 'id' | 'status'>): Promise<MessageItem> {
    const item: MessageItem = { ...m, id: randomUUID(), status: 'visible' };
    await this.putWithPointer('MSG', item.id, m.eventId, `MSG#${m.createdAt}#${item.id}`, item);
    return item;
  }
  /** Newest `limit` messages before `before` (exclusive), returned oldest first. */
  async listMessages(eventId: string, limit: number, before?: string) {
    const all = await this.prefix<MessageItem>(ev(eventId), 'MSG#', true);
    return all.filter((m) => !before || m.createdAt < before).slice(0, limit).reverse();
  }
  getMessage(id: string) { return this.byId<MessageItem>('MSG', id); }
  async hideMessage(id: string) {
    const m = await this.getMessage(id);
    return m ? this.setField<MessageItem>(m.eventId, m.sk, 'SET #s = :h', { ':h': 'hidden' }, { '#s': 'status' }) : null;
  }
  async mute(eventId: string, userId: string, until: string) { await this.db.send(new PutCommand({ TableName: this.table, Item: { PK: ev(eventId), SK: `MUTE#${userId}`, until } })); }
  async mutedUntil(eventId: string, userId: string) { return (await this.get<{ until: string }>(ev(eventId), `MUTE#${userId}`))?.until ?? null; }

  // ---- Q&A
  async ask(q: Omit<QuestionItem, 'id' | 'upvotes' | 'answer'>): Promise<QuestionItem> {
    const item: QuestionItem = { ...q, id: randomUUID(), upvotes: 0, answer: null };
    await this.putWithPointer('Q', item.id, q.eventId, `Q#${item.id}`, item);
    return item;
  }
  async listQuestions(eventId: string) { return (await this.prefix<QuestionItem>(ev(eventId), 'Q#')).sort((a, b) => b.upvotes - a.upvotes || a.createdAt.localeCompare(b.createdAt)); }
  getQuestion(id: string) { return this.byId<QuestionItem>('Q', id); }
  /** One upvote per user; a repeat returns the question unchanged. */
  async upvote(id: string, userId: string): Promise<QuestionItem | null> {
    const q = await this.getQuestion(id);
    if (!q) return null;
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName: this.table, Item: { PK: `Q#${id}`, SK: `UPVOTE#${userId}` }, ConditionExpression: 'attribute_not_exists(PK)' } },
        { Update: { TableName: this.table, Key: { PK: ev(q.eventId), SK: q.sk }, UpdateExpression: 'ADD upvotes :one', ExpressionAttributeValues: { ':one': 1 } } },
      ] }));
    } catch (e) { if (!(e instanceof TransactionCanceledException)) throw e; }
    return (await this.getQuestion(id))!.item;
  }
  async answer(id: string, answer: string) {
    const q = await this.getQuestion(id);
    return q ? this.setField<QuestionItem>(q.eventId, q.sk, 'SET answer = :a', { ':a': answer }) : null;
  }

  // ---- polls
  async createPoll(p: Omit<PollItem, 'id' | 'status'>): Promise<PollItem> {
    const item: PollItem = { ...p, id: randomUUID(), status: 'open' };
    await this.putWithPointer('POLL', item.id, p.eventId, `POLL#${item.id}`, item);
    return item;
  }
  async listPolls(eventId: string) { return (await this.prefix<PollItem>(ev(eventId), 'POLL#')).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
  getPoll(id: string) { return this.byId<PollItem>('POLL', id); }
  /** One vote per user on an open poll: 'voted' (counted now), 'already' (kept the first vote), 'closed', or null if unknown. */
  async vote(id: string, userId: string, optionId: string): Promise<{ poll: PollItem; outcome: 'voted' | 'already' | 'closed' | 'bad_option' } | null> {
    const p = await this.getPoll(id);
    if (!p) return null;
    const i = p.item.options.findIndex((o) => o.id === optionId);
    if (i < 0) return { poll: p.item, outcome: 'bad_option' };
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName: this.table, Item: { PK: `POLL#${id}`, SK: `VOTER#${userId}`, optionId }, ConditionExpression: 'attribute_not_exists(PK)' } },
        { Update: { TableName: this.table, Key: { PK: ev(p.eventId), SK: p.sk }, ConditionExpression: '#s = :open', UpdateExpression: `SET options[${i}].votes = options[${i}].votes + :one`, ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':open': 'open', ':one': 1 } } },
      ] }));
      return { poll: (await this.getPoll(id))!.item, outcome: 'voted' };
    } catch (e) {
      if (!(e instanceof TransactionCanceledException)) throw e;
      const [voter, poll] = (e.CancellationReasons ?? []).map((r) => r.Code === 'ConditionalCheckFailed');
      return { poll: p.item, outcome: voter ? 'already' : poll ? 'closed' : 'already' };
    }
  }
  async closePoll(id: string) {
    const p = await this.getPoll(id);
    return p ? this.setField<PollItem>(p.eventId, p.sk, 'SET #s = :c', { ':c': 'closed' }, { '#s': 'status' }) : null;
  }
}
