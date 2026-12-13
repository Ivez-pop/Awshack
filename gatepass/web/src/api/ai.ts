import { z } from 'zod';
import { ExtractionSchema, PosterVersionSchema } from '@contracts/modules/poster-ai/schemas';
import { AssistantAnswer, FaqSchema, KnowledgeVersion, UnansweredQuestion } from '@contracts/modules/event-assistant/schemas';
import { OkMessage, SignedUploadUrl } from '@contracts/shared/validation';
import type { ApiClient } from './client';

/** Poster scanner (Module 4) and event assistant (Module 8). */
export const aiApi = (api: ApiClient) => ({
  /** Uploads the poster straight to S3, then runs OCR + extraction (can take ~20 s). */
  async scanPoster(file: File, eventId?: string) {
    const u = await api.request('POST', '/v1/poster-extractions/upload-url', { body: { filename: file.name, contentType: file.type, sizeBytes: file.size, ...(eventId ? { eventId } : {}) }, schema: SignedUploadUrl });
    const r = await fetch(u.url, { method: 'PUT', headers: u.headers, body: file }).catch(() => null);
    if (!r?.ok) throw new Error('The upload to storage failed. Try again.');
    return api.request('POST', '/v1/poster-extractions', { body: { uploadId: u.uploadId, ...(eventId ? { eventId } : {}) }, schema: ExtractionSchema });
  },
  review: (id: string, fields: { field: string; action: 'accept' | 'edit' | 'reject'; value?: unknown }[]) => api.request('PATCH', `/v1/poster-extractions/${id}/fields`, { body: { fields }, schema: ExtractionSchema }),
  confirm: (id: string, eventId?: string) => api.request('POST', `/v1/poster-extractions/${id}/confirm`, { body: eventId ? { eventId } : {}, schema: ExtractionSchema }),
  posters: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/posters`, { schema: z.array(PosterVersionSchema), signal }),
  startConversation: (eventId: string) => api.request('POST', `/v1/events/${eventId}/assistant/conversations`, { schema: AssistantAnswer.pick({ conversationId: true }) }),
  ask: (eventId: string, conversationId: string, message: string) => api.request('POST', `/v1/events/${eventId}/assistant/conversations/${conversationId}/messages`, { body: { message }, schema: AssistantAnswer }),
  feedback: (messageId: string, helpful: boolean) => api.request('POST', `/v1/assistant/messages/${messageId}/feedback`, { body: { helpful }, schema: OkMessage }),
  faqs: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/faqs`, { schema: z.array(FaqSchema), signal }),
  createFaq: (eventId: string, question: string, answer: string) => api.request('POST', `/v1/events/${eventId}/faqs`, { body: { question, answer }, schema: FaqSchema }),
  updateFaq: (faqId: string, body: { status?: 'draft' | 'approved' | 'archived'; question?: string; answer?: string }) => api.request('PATCH', `/v1/faqs/${faqId}`, { body, schema: FaqSchema }),
  unanswered: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/unanswered-questions`, { schema: z.array(UnansweredQuestion), signal }),
  answerUnanswered: (id: string, answer: string, publishAsFaq: boolean) => api.request('POST', `/v1/unanswered-questions/${id}/answer`, { body: { answer, publishAsFaq }, schema: UnansweredQuestion }),
  knowledge: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/knowledge/versions`, { schema: z.array(KnowledgeVersion), signal }),
  refreshKnowledge: (eventId: string) => api.request('POST', `/v1/events/${eventId}/knowledge/refresh`, { schema: KnowledgeVersion }),
});
