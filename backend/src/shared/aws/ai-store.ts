import { randomUUID } from 'node:crypto';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { EXTRACTION_STATUSES, FAQ_STATUSES, FIELD_REVIEW_STATUSES, KNOWLEDGE_SOURCE_KINDS, UNANSWERED_STATUSES } from '../types';

/**
 * Poster extractions (Module 4) and event assistant data (Module 8), in the same single table as GateFlowStore.
 *
 *  PUPLOAD#<id>  META                 poster upload handed out (key, type, uploader; TTL)
 *  EXTRACT#<id>  META                 extraction: OCR text, field candidates with review state, issues
 *  EVENT#<e>     POSTER#<0000v>       poster version: S3 key, extraction, the fields it confirmed
 *  EVENT#<e>     FAQ#<id>             FAQ                             FAQ#<id> META -> eventId
 *  EVENT#<e>     KNOW#<0000v>         knowledge version with its documents (built only from confirmed/approved sources)
 *  EVENT#<e>     KNOWACTIVE           pointer to the active knowledge version
 *  CONV#<id>     META                 conversation (event, user);   CONV#<id> MSG#<at>#<id> turns;   AMSG#<id> META -> conversation
 *  EVENT#<e>     UNANS#<at>#<id>      question the assistant could not answer;   UNANS#<id> META -> eventId, sk
 */
export type ReviewStatus = (typeof FIELD_REVIEW_STATUSES)[number];
export interface FieldRow { field: string; value: unknown; confidence: number; sourceText: string; reviewStatus: ReviewStatus; confirmedValue?: unknown }
export interface ExtractionItem {
  id: string; userId: string; eventId: string | null; status: (typeof EXTRACTION_STATUSES)[number]; uploadId: string; key: string; contentType: string;
  ocrText: string; fields: FieldRow[]; issues: { kind: 'missing' | 'conflict'; field: string; detail: string }[]; createdAt: string; error?: string;
}
export interface PosterVersionItem { eventId: string; version: number; key: string; uploadedAt: string; extractionId: string | null; fields: Record<string, unknown> }
export interface FaqItem { id: string; eventId: string; question: string; answer: string; status: (typeof FAQ_STATUSES)[number]; createdAt: string }
export interface KnowledgeDoc { id: string; sourceKind: (typeof KNOWLEDGE_SOURCE_KINDS)[number]; sourceId: string; title: string; content: string }
export interface KnowledgeVersionItem { eventId: string; version: number; id: string; status: 'building' | 'active' | 'superseded'; docs: KnowledgeDoc[]; createdAt: string }
export interface TurnItem { id: string; conversationId: string; role: 'user' | 'assistant'; content: string; at: string; citations?: { documentId: string; sourceKind: string; title: string }[]; helpful?: boolean }
export interface UnansweredItem { id: string; eventId: string; question: string; status: (typeof UNANSWERED_STATUSES)[number]; askedAt: string; askedBy: string; answer?: string }

const ev = (e: string) => `EVENT#${e}`;
const pad = (n: number) => String(n).padStart(6, '0');
const strip = <T>(i: Record<string, unknown>) => { const { PK: _p, SK: _s, ttl: _t, ...rest } = i; return rest as T; };

export class AiStore {
  constructor(private readonly db: DynamoDBDocumentClient, private readonly table: string) {}

  private async get<T>(PK: string, SK: string): Promise<T | null> {
    const r = await this.db.send(new GetCommand({ TableName: this.table, Key: { PK, SK }, ConsistentRead: true }));
    return r.Item ? strip<T>(r.Item) : null;
  }
  private async prefix<T>(PK: string, p: string): Promise<T[]> {
    const out: T[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const r = await this.db.send(new QueryCommand({ TableName: this.table, ConsistentRead: true, ExclusiveStartKey, KeyConditionExpression: 'PK = :pk AND begins_with(SK, :p)', ExpressionAttributeValues: { ':pk': PK, ':p': p } }));
      out.push(...(r.Items ?? []).map((i) => strip<T>(i)));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }
  private put(PK: string, SK: string, item: object) { return this.db.send(new PutCommand({ TableName: this.table, Item: { PK, SK, ...item } })); }

  // ---- poster uploads and extractions
  async createUpload(u: { id: string; key: string; contentType: string; userId: string; eventId: string | null; expiresAtEpoch: number }) {
    await this.put(`PUPLOAD#${u.id}`, 'META', { ...u, ttl: u.expiresAtEpoch + 86_400 });
  }
  getUpload(id: string) { return this.get<{ id: string; key: string; contentType: string; userId: string; eventId: string | null; expiresAtEpoch: number }>(`PUPLOAD#${id}`, 'META'); }
  async saveExtraction(x: ExtractionItem) { await this.put(`EXTRACT#${x.id}`, 'META', x); }
  getExtraction(id: string) { return this.get<ExtractionItem>(`EXTRACT#${id}`, 'META'); }

  async listPosters(eventId: string) { return this.prefix<PosterVersionItem>(ev(eventId), 'POSTER#'); }
  /** Next version number; a concurrent writer of the same version fails and retries. */
  async addPoster(p: Omit<PosterVersionItem, 'version'>): Promise<PosterVersionItem> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const version = (await this.listPosters(p.eventId)).length + 1;
      try {
        await this.db.send(new PutCommand({ TableName: this.table, Item: { PK: ev(p.eventId), SK: `POSTER#${pad(version)}`, ...p, version }, ConditionExpression: 'attribute_not_exists(PK)' }));
        return { ...p, version };
      } catch (e) { if (!(e instanceof Error && e.name === 'ConditionalCheckFailedException')) throw e; }
    }
    throw new Error('poster version contention: retry');
  }

  // ---- FAQs
  async createFaq(f: Omit<FaqItem, 'id'>): Promise<FaqItem> {
    const item: FaqItem = { ...f, id: randomUUID() };
    await this.db.send(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName: this.table, Item: { PK: ev(f.eventId), SK: `FAQ#${item.id}`, ...item } } },
      { Put: { TableName: this.table, Item: { PK: `FAQ#${item.id}`, SK: 'META', eventId: f.eventId } } },
    ] }));
    return item;
  }
  listFaqs(eventId: string) { return this.prefix<FaqItem>(ev(eventId), 'FAQ#'); }
  async getFaq(id: string) {
    const ptr = await this.get<{ eventId: string }>(`FAQ#${id}`, 'META');
    return ptr ? this.get<FaqItem>(ev(ptr.eventId), `FAQ#${id}`) : null;
  }
  async updateFaq(f: FaqItem) { await this.put(ev(f.eventId), `FAQ#${f.id}`, f); return f; }

  // ---- knowledge versions
  listKnowledge(eventId: string) { return this.prefix<KnowledgeVersionItem>(ev(eventId), 'KNOW#'); }
  async activeKnowledge(eventId: string) {
    const p = await this.get<{ version: number }>(ev(eventId), 'KNOWACTIVE');
    return p ? this.get<KnowledgeVersionItem>(ev(eventId), `KNOW#${pad(p.version)}`) : null;
  }
  /** Writes a new version and switches the active pointer in one transaction; the previous active version becomes superseded. */
  async publishKnowledge(eventId: string, docs: KnowledgeDoc[], at: string): Promise<KnowledgeVersionItem> {
    const prev = await this.activeKnowledge(eventId);
    const version = (await this.listKnowledge(eventId)).length + 1;
    const item: KnowledgeVersionItem = { eventId, version, id: randomUUID(), status: 'active', docs, createdAt: at };
    await this.db.send(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName: this.table, Item: { PK: ev(eventId), SK: `KNOW#${pad(version)}`, ...item }, ConditionExpression: 'attribute_not_exists(PK)' } },
      { Put: { TableName: this.table, Item: { PK: ev(eventId), SK: 'KNOWACTIVE', version } } },
      ...(prev ? [{ Update: { TableName: this.table, Key: { PK: ev(eventId), SK: `KNOW#${pad(prev.version)}` }, UpdateExpression: 'SET #s = :s', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':s': 'superseded' } } }] : []),
    ] }));
    return item;
  }

  // ---- conversations
  async startConversation(eventId: string, userId: string, at: string) {
    const id = randomUUID();
    await this.put(`CONV#${id}`, 'META', { id, eventId, userId, createdAt: at });
    return id;
  }
  getConversation(id: string) { return this.get<{ id: string; eventId: string; userId: string }>(`CONV#${id}`, 'META'); }
  turns(conversationId: string) { return this.prefix<TurnItem>(`CONV#${conversationId}`, 'MSG#'); }
  async addTurn(t: Omit<TurnItem, 'id'>): Promise<TurnItem> {
    const item: TurnItem = { ...t, id: randomUUID() };
    const sk = `MSG#${t.at}#${item.id}`;
    await this.db.send(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName: this.table, Item: { PK: `CONV#${t.conversationId}`, SK: sk, ...item } } },
      { Put: { TableName: this.table, Item: { PK: `AMSG#${item.id}`, SK: 'META', conversationId: t.conversationId, sk } } },
    ] }));
    return item;
  }
  async rateTurn(messageId: string, helpful: boolean): Promise<{ conversationId: string } | null> {
    const ptr = await this.get<{ conversationId: string; sk: string }>(`AMSG#${messageId}`, 'META');
    if (!ptr) return null;
    await this.db.send(new UpdateCommand({ TableName: this.table, Key: { PK: `CONV#${ptr.conversationId}`, SK: ptr.sk }, UpdateExpression: 'SET helpful = :h', ExpressionAttributeValues: { ':h': helpful } }));
    return { conversationId: ptr.conversationId };
  }

  // ---- unanswered questions
  async addUnanswered(u: Omit<UnansweredItem, 'id' | 'status'>): Promise<UnansweredItem> {
    const item: UnansweredItem = { ...u, id: randomUUID(), status: 'open' };
    const sk = `UNANS#${u.askedAt}#${item.id}`;
    await this.db.send(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName: this.table, Item: { PK: ev(u.eventId), SK: sk, ...item } } },
      { Put: { TableName: this.table, Item: { PK: `UNANS#${item.id}`, SK: 'META', eventId: u.eventId, sk } } },
    ] }));
    return item;
  }
  listUnanswered(eventId: string) { return this.prefix<UnansweredItem>(ev(eventId), 'UNANS#'); }
  async getUnanswered(id: string) {
    const ptr = await this.get<{ eventId: string; sk: string }>(`UNANS#${id}`, 'META');
    return ptr ? { item: (await this.get<UnansweredItem>(ev(ptr.eventId), ptr.sk))!, sk: ptr.sk } : null;
  }
  async answerUnanswered(eventId: string, sk: string, answer: string) {
    await this.db.send(new UpdateCommand({ TableName: this.table, Key: { PK: ev(eventId), SK: sk }, UpdateExpression: 'SET #s = :a, answer = :t', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':a': 'answered', ':t': answer } }));
  }
}
