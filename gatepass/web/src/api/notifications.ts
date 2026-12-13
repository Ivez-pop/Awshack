import { z } from 'zod';
import { AnnouncementSchema, ChatMessageSchema, NotificationPreferencesSchema, NotificationSchema, PollSchema, QuestionSchema } from '@contracts/modules/notifications/schemas';
import { OkMessage } from '@contracts/shared/validation';
import type { ApiClient } from './client';

/** Announcements, in-app notifications and the event room (chat, Q&A, polls) over REST. */
export const notificationsApi = (api: ApiClient) => ({
  announcements: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/announcements`, { schema: z.array(AnnouncementSchema), signal }),
  announce: (eventId: string, body: { title: string; body: string; notifyRegistrants: boolean }) => api.request('POST', `/v1/events/${eventId}/announcements`, { body, schema: AnnouncementSchema }),
  pin: (id: string, pinned: boolean) => api.request(pinned ? 'PUT' : 'DELETE', `/v1/announcements/${id}/pin`, { schema: AnnouncementSchema }),
  inbox: (signal?: AbortSignal) => api.request('GET', '/v1/notifications', { query: { limit: 50 }, schema: z.array(NotificationSchema), signal }),
  markRead: (id: string) => api.request('POST', `/v1/notifications/${id}/read`, { schema: OkMessage }),
  markAllRead: () => api.request('POST', '/v1/notifications/read-all', { schema: OkMessage }),
  preferences: (signal?: AbortSignal) => api.request('GET', '/v1/users/me/notification-preferences', { schema: NotificationPreferencesSchema, signal }),
  savePreferences: (body: z.input<typeof NotificationPreferencesSchema>) => api.request('PUT', '/v1/users/me/notification-preferences', { body, schema: NotificationPreferencesSchema }),
  messages: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/chat/messages`, { query: { limit: 50 }, schema: z.array(ChatMessageSchema), signal }),
  post: (eventId: string, body: string) => api.request('POST', `/v1/events/${eventId}/chat/messages`, { body: { body }, schema: ChatMessageSchema }),
  report: (messageId: string, reason: string) => api.request('POST', `/v1/chat/messages/${messageId}/reports`, { body: { reason }, schema: OkMessage }),
  hide: (messageId: string) => api.request('POST', `/v1/chat/messages/${messageId}/hide`, { schema: OkMessage }),
  mute: (eventId: string, userId: string, minutes: number) => api.request('POST', `/v1/events/${eventId}/chat/mutes`, { body: { userId, minutes }, schema: OkMessage }),
  questions: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/questions`, { schema: z.array(QuestionSchema), signal }),
  ask: (eventId: string, body: string) => api.request('POST', `/v1/events/${eventId}/questions`, { body: { body }, schema: QuestionSchema }),
  upvote: (questionId: string) => api.request('PUT', `/v1/questions/${questionId}/upvote`, { schema: QuestionSchema }),
  answer: (questionId: string, answer: string) => api.request('POST', `/v1/questions/${questionId}/answer`, { body: { answer }, schema: QuestionSchema }),
  polls: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/polls`, { schema: z.array(PollSchema), signal }),
  createPoll: (eventId: string, question: string, options: string[]) => api.request('POST', `/v1/events/${eventId}/polls`, { body: { question, options }, schema: PollSchema }),
  vote: (pollId: string, optionId: string) => api.request('POST', `/v1/polls/${pollId}/votes`, { body: { optionId }, schema: PollSchema }),
  closePoll: (pollId: string) => api.request('POST', `/v1/polls/${pollId}/close`, { schema: PollSchema }),
});
