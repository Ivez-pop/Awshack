import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { GateFlowStore } from '../../src/shared/aws/store';
import { AiStore } from '../../src/shared/aws/ai-store';
import { NotificationStore } from '../../src/shared/aws/notifications';
import { parseModelJson } from '../../src/shared/aws/bedrock';
import { createPosterHandlers, localToUtc, toEventPatch } from '../../src/modules/poster-ai/poster-flow';
import { BASIC_MODE_NOTE, closestFaq, createAssistantHandlers } from '../../src/modules/event-assistant/assistant-flow';
import type { AnswerGenerator } from '../../src/modules/event-assistant/ports';
import { DDB_LOCAL_DIR, startDynamoLocal } from './helpers/ddb-local';

describe('AI helpers', () => {
  it('reads poster wall-clock times in the campus time zone', () => {
    expect(localToUtc('2026-03-20', '18:30', 'Asia/Kolkata')).toBe('2026-03-20T13:00:00.000Z');
    expect(localToUtc('2026-03-20', '6pm', 'UTC')).toBeNull();
  });
  it('maps only confirmed fields to an event patch', () => {
    const p = toEventPatch({ title: 'Robo Wars', date: '2026-03-20', start_time: '10:00', end_time: '12:00', venue: 'Hall A', contact: 'robo@example.edu' }, 'UTC');
    expect(p).toMatchObject({ title: 'Robo Wars', venueName: 'Hall A', startsAt: '2026-03-20T10:00:00.000Z', endsAt: '2026-03-20T12:00:00.000Z', extraDescription: ['Contact: robo@example.edu'] });
  });
  it('accepts JSON wrapped in prose and rejects anything else', () => {
    expect(parseModelJson('Sure! ```json\n{"answered": false}\n```', z.object({ answered: z.boolean() }))).toEqual({ answered: false });
    expect(() => parseModelJson('no idea', z.object({}))).toThrow();
  });
  it('basic mode matches an FAQ only when most of its words appear', () => {
    const faqs = [{ id: 'f', sourceKind: 'faq' as const, sourceId: 'f', title: 'Is there parking on campus?', content: 'Q: Is there parking on campus?\nA: Lot C.' }];
    expect(closestFaq('where is parking on campus', faqs)?.id).toBe('f');
    expect(closestFaq('what time does it start', faqs)).toBeNull();
  });
});

describe.skipIf(!DDB_LOCAL_DIR)('poster extraction and event assistant (DynamoDB Local)', () => {
  let d: Awaited<ReturnType<typeof startDynamoLocal>>;
  let store: GateFlowStore, ai: AiStore, notes: NotificationStore;
  const ORG = { kind: 'user', userId: 'org', roles: ['organizer'] };
  const STU = { kind: 'user', userId: 'stu', roles: ['student'] };
  const notified: { ids: string[]; title: string }[] = [];
  const call = (h: Record<string, Function>, op: string, principal: unknown, params: Record<string, string> = {}, body: unknown = {}, query: unknown = {}) => h[op]!({ principal, params, body, query }) as Promise<any>;
  const POSTER = 'ROBO WARS 2026\nMarch 20 | 10:00 - 12:00\nVenue: Hall A\nOpen to all years';

  beforeAll(async () => { d = await startDynamoLocal(); store = new GateFlowStore(d.doc, d.table); ai = new AiStore(d.doc, d.table); notes = new NotificationStore(d.doc, d.table); }, 60_000);
  afterAll(() => d?.stop());

  it('poster: extract, drop hallucinations, review, confirm into a new draft event with a poster version', async () => {
    const poster = createPosterHandlers({
      ai, events: store, timezone: 'UTC', bucket: { bucket: 'b', region: 'eu-west-1', creds: () => ({ accessKeyId: 'AKIDTEST', secretAccessKey: 's' }) },
      ocr: { extractText: async () => ({ text: POSTER, lines: [] }) },
      extractor: { extract: async () => [
        { field: 'title', value: 'Robo Wars 2026', confidence: 0.95, sourceText: 'ROBO WARS 2026' },
        { field: 'date', value: '2026-03-20', confidence: 0.9, sourceText: 'March 20' },
        { field: 'start_time', value: '10:00', confidence: 0.9, sourceText: '10:00' },
        { field: 'venue', value: 'Hall A', confidence: 0.9, sourceText: 'Venue: Hall A' },
        { field: 'contact', value: 'fake@example.edu', confidence: 0.8, sourceText: 'call us at 555' }, // not on the poster: dropped
      ] },
    });
    const up = await call(poster, 'posterAi.createUploadUrl', ORG, {}, { filename: 'p.png', contentType: 'image/png', sizeBytes: 1000 });
    expect(new URL(up.url).pathname).toMatch(/^\/uploads\/posters\/.+\.png$/);
    const x = await call(poster, 'posterAi.start', ORG, {}, { uploadId: up.uploadId });
    expect(x.status).toBe('needs_review');
    expect(x.fields.map((f: { field: string }) => f.field)).toEqual(['title', 'date', 'start_time', 'venue']);
    await expect(call(poster, 'posterAi.confirm', ORG, { extractionId: x.id }, {})).rejects.toMatchObject({ code: 'UNPROCESSABLE' }); // pending fields
    await call(poster, 'posterAi.reviewFields', ORG, { extractionId: x.id }, { fields: [
      { field: 'title', action: 'accept' }, { field: 'date', action: 'accept' }, { field: 'start_time', action: 'accept' }, { field: 'venue', action: 'edit', value: 'Hall A (Block 2)' },
    ] });
    await expect(call(poster, 'posterAi.get', STU, { extractionId: x.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const done = await call(poster, 'posterAi.confirm', ORG, { extractionId: x.id }, {});
    const e = (await store.getEvent(done.eventId))!;
    expect(e).toMatchObject({ title: 'Robo Wars 2026', venueName: 'Hall A (Block 2)', startsAt: '2026-03-20T10:00:00.000Z', status: 'draft', ownerSub: 'org' });
    expect((await call(poster, 'posterAi.listPosterVersions', ORG, { eventId: e.eventId })).items).toHaveLength(1);
  });

  it('assistant: grounded answers with citations, unknowns forwarded, organiser answers become FAQs; no cross-event knowledge', async () => {
    const mk = async (title: string, venue: string) => {
      const e = await store.createEvent({ ownerSub: 'org', title, description: '', category: 'tech', venueName: venue, capacity: 50 });
      return e.eventId;
    };
    const a = await mk('Hack Night', 'Hall A'), b = await mk('Secret Gala', 'Rooftop');
    const seen: string[][] = [];
    const generator: AnswerGenerator = { generate: async (i) => {
      seen.push(i.passages.map((p) => p.content));
      const venue = i.passages.find((p) => p.content.includes('Venue:'));
      return /where/i.test(i.question) && venue ? { answer: 'In Hall A.', usedPassageIds: [venue.id] } : { unknown: true };
    } };
    const h = createAssistantHandlers({ ai, events: store, announcements: notes, generator, notify: async (ids, n) => { notified.push({ ids, title: n.title }); } });
    const { conversationId } = await call(h, 'eventAssistant.startConversation', ORG, { eventId: a });
    const r1 = await call(h, 'eventAssistant.ask', ORG, { eventId: a, conversationId }, { message: 'Where is it?' });
    expect(r1).toMatchObject({ answered: true, answer: 'In Hall A.', citations: [{ sourceKind: 'event_details', documentId: a }] });
    expect(seen.flat().some((c) => c.includes('Rooftop'))).toBe(false); // event B never reaches event A's assistant

    const r2 = await call(h, 'eventAssistant.ask', ORG, { eventId: a, conversationId }, { message: 'Is there parking?' });
    expect(r2).toMatchObject({ answered: false, answer: null, forwardedToOrganizer: true });
    expect(notified.at(-1)).toMatchObject({ ids: ['org'] });
    const [q] = (await call(h, 'eventAssistant.listUnanswered', ORG, { eventId: a })).items;
    await call(h, 'eventAssistant.answerUnanswered', ORG, { questionId: q.id }, { answer: 'Yes, Lot C.', publishAsFaq: true });
    expect((await call(h, 'eventAssistant.listFaqs', null, { eventId: a })).items).toEqual([expect.objectContaining({ question: 'Is there parking?', status: 'approved' })]);
    expect((await call(h, 'eventAssistant.listFaqs', null, { eventId: b })).items).toEqual([]);

    // basic mode (no model): approved FAQ, clearly labelled
    const basic = createAssistantHandlers({ ai, events: store, announcements: notes });
    const c2 = (await call(basic, 'eventAssistant.startConversation', ORG, { eventId: a })).conversationId;
    const r3 = await call(basic, 'eventAssistant.ask', ORG, { eventId: a, conversationId: c2 }, { message: 'is there parking available' });
    expect(r3.answer).toBe(`Yes, Lot C.\n\n${BASIC_MODE_NOTE}`);
    const versions = (await call(h, 'eventAssistant.listKnowledgeVersions', ORG, { eventId: a })).items;
    expect(versions[0]).toMatchObject({ status: 'active', documentCount: 2 }); // event details + the new FAQ
    expect(versions.slice(1).every((v: { status: string }) => v.status === 'superseded')).toBe(true);
  });
});
