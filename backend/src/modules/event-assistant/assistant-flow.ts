import { createHash } from 'node:crypto';
import type { z } from 'zod';
import { AppError } from '../../shared';
import type { Handler, HandlerMap } from '../../shared';
import type { Principal } from '../../shared/types';
import type { AiStore, FaqItem, KnowledgeDoc, KnowledgeVersionItem } from '../../shared/aws/ai-store';
import type { NotificationStore } from '../../shared/aws/notifications';
import type { EventItem, GateFlowStore } from '../../shared/aws/store';
import { isIngestible } from './eligibility';
import type { AnswerGenerator } from './ports';
import type * as v from './schemas';

type Body<T extends z.ZodType> = z.infer<T>;

export interface AssistantDeps {
  ai: AiStore;
  events: Pick<GateFlowStore, 'getEvent'>;
  announcements: Pick<NotificationStore, 'listAnnouncements'>;
  /** Absent when no model is configured: answers then come from approved FAQs only, labelled as basic mode. */
  generator?: AnswerGenerator;
  /** Tells the organiser about a question the assistant could not answer, and the asker about the organiser's answer. */
  notify?: (userIds: string[], n: { title: string; body: string; eventId: string }) => Promise<void>;
  now?: () => Date;
}

export const ASSISTANT_OPERATION_IDS = [
  'eventAssistant.startConversation', 'eventAssistant.ask', 'eventAssistant.feedback', 'eventAssistant.listFaqs', 'eventAssistant.createFaq',
  'eventAssistant.updateFaq', 'eventAssistant.listUnanswered', 'eventAssistant.answerUnanswered', 'eventAssistant.listKnowledgeVersions', 'eventAssistant.refreshKnowledge',
] as const;

export const BASIC_MODE_NOTE = '(Basic answer mode: the AI assistant is not configured, so this is the closest approved FAQ.)';
const user = (p: Principal | null) => { if (p?.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.'); return p; };
const faqView = (f: FaqItem) => ({ id: f.id, eventId: f.eventId, question: f.question, answer: f.answer, status: f.status });
const versionView = (k: KnowledgeVersionItem) => ({ id: k.id, version: k.version, status: k.status, documentCount: k.docs.length, createdAt: k.createdAt });
const fmt = (iso?: string | null) => (iso ? new Date(iso).toUTCString() : null);

/** The confirmed event record as one knowledge document. Poster extractions only reach it after the organiser confirms them. */
export function eventDocument(e: EventItem): KnowledgeDoc {
  const lines = [
    `Event: ${e.title}`, `Status: ${e.status}`, `Category: ${e.category}`, e.description && `Description: ${e.description}`,
    e.startsAt && `Starts: ${fmt(e.startsAt)}`, e.endsAt && `Ends: ${fmt(e.endsAt)}`,
    e.venueName && `Venue: ${e.venueName}`, e.venueAddress && `Venue address: ${e.venueAddress}`,
    e.capacity && `Capacity: ${e.capacity} seats`,
    e.registrationOpensAt && `Registration opens: ${fmt(e.registrationOpensAt)}`, e.registrationClosesAt && `Registration closes: ${fmt(e.registrationClosesAt)}`,
    e.eligibility?.departments?.length && `Open to departments: ${e.eligibility.departments.join(', ')}`,
    e.eligibility?.yearsOfStudy?.length && `Open to years of study: ${e.eligibility.yearsOfStudy.join(', ')}`,
    e.eligibility?.notes && `Eligibility: ${e.eligibility.notes}`,
    ...(e.schedule ?? []).map((s) => `Schedule: ${s.title}, ${fmt(s.startsAt)} to ${fmt(s.endsAt)}${s.venue ? `, ${s.venue}` : ''}`),
    ...(e.ticketTypes ?? []).map((t) => `Ticket type: ${t.name}, ${t.capacity} seats, ${t.priceMinor ? `price ${(t.priceMinor / 100).toFixed(2)}` : 'free'}${t.eligibility?.yearsOfStudy?.length ? `, years ${t.eligibility.yearsOfStudy.join(', ')}` : ''}`),
  ].filter(Boolean);
  return { id: `event-${e.eventId}`, sourceKind: 'event_details', sourceId: e.eventId, title: e.title, content: lines.join('\n') };
}
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
/** Basic mode: the FAQ whose question shares most words with the question, if it shares at least half of them. */
export function closestFaq(question: string, faqs: KnowledgeDoc[]): KnowledgeDoc | null {
  const q = words(question);
  let best: { d: KnowledgeDoc; score: number } | null = null;
  for (const d of faqs) {
    const f = words(d.title);
    const score = f.size ? [...f].filter((w) => q.has(w)).length / f.size : 0;
    if (score >= 0.5 && (!best || score > best.score)) best = { d, score };
  }
  return best?.d ?? null;
}

/** Only confirmed event details, published announcements and approved FAQs, and only this event's (isIngestible is the gate). */
async function sources(d: AssistantDeps, e: EventItem): Promise<KnowledgeDoc[]> {
  const [anns, faqs] = await Promise.all([d.announcements.listAnnouncements(e.eventId), d.ai.listFaqs(e.eventId)]);
  return [
    ...(isIngestible({ sourceKind: 'event_details', sourceId: e.eventId, confirmed: true, approved: true }) ? [eventDocument(e)] : []),
    ...anns.filter((a) => isIngestible({ sourceKind: 'announcement', sourceId: a.id, confirmed: true, approved: true }))
      .map((a): KnowledgeDoc => ({ id: `ann-${a.id}`, sourceKind: 'announcement', sourceId: a.id, title: a.title, content: `${a.title}\n${a.body}` })),
    ...faqs.filter((f) => isIngestible({ sourceKind: 'faq', sourceId: f.id, confirmed: true, approved: f.status === 'approved' }))
      .map((f): KnowledgeDoc => ({ id: `faq-${f.id}`, sourceKind: 'faq', sourceId: f.id, title: f.question, content: `Q: ${f.question}\nA: ${f.answer}` })),
  ];
}
const digest = (docs: KnowledgeDoc[]) => createHash('sha256').update(JSON.stringify(docs)).digest('hex');
/** Rebuilds whenever a confirmed source changed since the active version (or none exists), so answers never use stale facts. */
export async function rebuildKnowledge(d: AssistantDeps, e: EventItem, force = false) {
const [docs, active] = await Promise.all([sources(d, e), d.ai.activeKnowledge(e.eventId)]);
if (!force && active && digest(active.docs) === digest(docs)) return active;
return d.ai.publishKnowledge(e.eventId, docs, (d.now ?? (() => new Date()))().toISOString());
}


export function createAssistantHandlers(d: AssistantDeps): HandlerMap {
  const now = () => (d.now ?? (() => new Date()))().toISOString();
  const { ai } = d;

  async function eventOf(eventId: string) {
    const e = await d.events.getEvent(eventId);
    if (!e) throw new AppError('NOT_FOUND', 'Event not found.');
    return e;
  }
  const manages = (e: EventItem, p: Extract<Principal, { kind: 'user' }>) => e.ownerSub === p.userId || p.roles.includes('admin');
  async function managed(p: Principal | null, eventId: string) {
    const u = user(p);
    const e = await eventOf(eventId);
    if (!manages(e, u)) throw new AppError('NOT_FOUND', 'Not found.');
    return { u, e };
  }

  async function answer(e: EventItem, question: string, history: { role: 'user' | 'assistant'; content: string }[]) {
    const k = await rebuildKnowledge(d, e);
    if (!d.generator) {
      const hit = closestFaq(question, k.docs.filter((x) => x.sourceKind === 'faq'));
      return hit ? { text: `${hit.content.split('\nA: ')[1]}\n\n${BASIC_MODE_NOTE}`, used: [hit] } : null;
    }
    const r = await d.generator.generate({ question, history, passages: k.docs.map((x) => ({ id: x.id, content: x.content })) });
    if ('unknown' in r) return null;
    return { text: r.answer, used: k.docs.filter((x) => r.usedPassageIds.includes(x.id)) };
  }

  const ask: Handler = async ({ principal, params, body }) => {
    const u = user(principal);
    const conv = await ai.getConversation(params.conversationId!);
    if (!conv || conv.userId !== u.userId || conv.eventId !== params.eventId) throw new AppError('NOT_FOUND', 'Conversation not found.');
    const e = await eventOf(conv.eventId);
    const question = (body as Body<typeof v.AskAssistantBody>).message;
    const history = (await ai.turns(conv.id)).map((t) => ({ role: t.role, content: t.content }));
    await ai.addTurn({ conversationId: conv.id, role: 'user', content: question, at: now() });
    const a = await answer(e, question, history);
    const citations = (a?.used ?? []).map((x) => ({ documentId: x.sourceKind === 'event_details' ? e.eventId : x.sourceId, sourceKind: x.sourceKind, title: x.title }));
    const turn = await ai.addTurn({ conversationId: conv.id, role: 'assistant', content: a?.text ?? 'I could not find that in the event information. I have passed your question to the organisers.', at: now(), citations });
    let forwarded = false;
    if (!a) {
      await ai.addUnanswered({ eventId: e.eventId, question, askedAt: now(), askedBy: u.userId });
      await d.notify?.([e.ownerSub], { title: `New question about ${e.title}`, body: `The assistant could not answer: "${question}". Answer it from the event workspace to add it to the FAQ.`, eventId: e.eventId });
      forwarded = true;
    }
    return { messageId: turn.id, conversationId: conv.id, answer: a?.text ?? null, answered: !!a, citations, forwardedToOrganizer: forwarded };
  };

  return {
    'eventAssistant.startConversation': async ({ principal, params }) => {
      const u = user(principal);
      const e = await eventOf(params.eventId!);
      if (e.status !== 'published' && e.status !== 'completed' && !manages(e, u)) throw new AppError('NOT_FOUND', 'Event not found.');
      return { conversationId: await ai.startConversation(e.eventId, u.userId, now()) };
    },
    'eventAssistant.ask': ask,
    'eventAssistant.feedback': async ({ principal, params, body }) => {
      const u = user(principal);
      const r = await ai.rateTurn(params.messageId!, (body as Body<typeof v.FeedbackBody>).helpful);
      if (!r || (await ai.getConversation(r.conversationId))?.userId !== u.userId) throw new AppError('NOT_FOUND', 'Message not found.');
      return { ok: true };
    },
    'eventAssistant.listFaqs': async ({ principal, params }) => {
      const e = await eventOf(params.eventId!);
      const all = await ai.listFaqs(e.eventId);
      const manager = principal?.kind === 'user' && manages(e, principal);
      return { items: all.filter((f) => manager || f.status === 'approved').map(faqView), nextCursor: null };
    },
    'eventAssistant.createFaq': async ({ principal, params, body }) => {
      const { e } = await managed(principal, params.eventId!);
      const b = body as Body<typeof v.FaqBody>;
      return faqView(await ai.createFaq({ eventId: e.eventId, question: b.question, answer: b.answer, status: 'approved', createdAt: now() })); // the organiser wrote it: approved
    },
    'eventAssistant.updateFaq': async ({ principal, params, body }) => {
      const f = await ai.getFaq(params.faqId!);
      if (!f) throw new AppError('NOT_FOUND', 'FAQ not found.');
      await managed(principal, f.eventId);
      return faqView(await ai.updateFaq({ ...f, ...(body as Body<typeof v.UpdateFaqBody>) }));
    },
    'eventAssistant.listUnanswered': async ({ params }) => ({
      items: (await ai.listUnanswered(params.eventId!)).map((q) => ({ id: q.id, question: q.question, status: q.status, askedAt: q.askedAt })), nextCursor: null,
    }),
    'eventAssistant.answerUnanswered': async ({ principal, params, body }) => {
      const q = await ai.getUnanswered(params.questionId!);
      if (!q) throw new AppError('NOT_FOUND', 'Question not found.');
      const { e } = await managed(principal, q.item.eventId);
      const b = body as Body<typeof v.AnswerUnansweredBody>;
      await ai.answerUnanswered(e.eventId, q.sk, b.answer);
      if (b.publishAsFaq) await ai.createFaq({ eventId: e.eventId, question: q.item.question, answer: b.answer, status: 'approved', createdAt: now() });
      await d.notify?.([q.item.askedBy], { title: `Answer from the organisers of ${e.title}`, body: `"${q.item.question}": ${b.answer}`, eventId: e.eventId });
      return { id: q.item.id, question: q.item.question, status: 'answered', askedAt: q.item.askedAt };
    },
    'eventAssistant.listKnowledgeVersions': async ({ params }) => ({ items: (await ai.listKnowledge(params.eventId!)).reverse().map(versionView), nextCursor: null }),
    'eventAssistant.refreshKnowledge': async ({ principal, params }) => {
      const { e } = await managed(principal, params.eventId!);
      return versionView(await rebuildKnowledge(d, e, true));
    },
  };
}
