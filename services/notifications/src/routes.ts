import { defineModule } from '@cep/shared';
import { OkMessage } from '@cep/validation';
import { notifications as v } from '@cep/validation';

const org = { roles: ['organizer', 'admin'] } as const;
const ownEvent = { resource: 'event', param: 'eventId' } as const;

export const notificationsModule = defineModule({
  number: 7,
  id: 'notifications',
  name: 'Event Communication & Notifications',
  routes: [
    { name: 'createAnnouncement', method: 'POST', path: '/v1/events/{eventId}/announcements', summary: 'Post an announcement (fan-out via email + in-app)', auth: org, ownership: ownEvent, body: v.CreateAnnouncementBody, response: { schema: v.AnnouncementSchema } },
    { name: 'listAnnouncements', method: 'GET', path: '/v1/events/{eventId}/announcements', summary: 'List announcements (pinned first)', auth: 'public', response: { schema: v.AnnouncementSchema, list: true } },
    { name: 'pinAnnouncement', method: 'PUT', path: '/v1/announcements/{announcementId}/pin', summary: 'Pin', auth: org, response: { status: 200, schema: v.AnnouncementSchema } },
    { name: 'unpinAnnouncement', method: 'DELETE', path: '/v1/announcements/{announcementId}/pin', summary: 'Unpin', auth: org, response: { status: 200, schema: v.AnnouncementSchema } },
    { name: 'list', method: 'GET', path: '/v1/notifications', summary: 'My in-app notifications', auth: 'authenticated', query: v.ListNotificationsQuery, response: { schema: v.NotificationSchema, list: true } },
    { name: 'markRead', method: 'POST', path: '/v1/notifications/{notificationId}/read', summary: 'Mark one as read', auth: 'authenticated', response: { status: 200, schema: OkMessage } },
    { name: 'markAllRead', method: 'POST', path: '/v1/notifications/read-all', summary: 'Mark all as read', auth: 'authenticated', response: { status: 200, schema: OkMessage } },
    { name: 'getPreferences', method: 'GET', path: '/v1/users/me/notification-preferences', summary: 'Get notification preferences', auth: 'authenticated', response: { schema: v.NotificationPreferencesSchema } },
    { name: 'putPreferences', method: 'PUT', path: '/v1/users/me/notification-preferences', summary: 'Replace notification preferences', auth: 'authenticated', body: v.NotificationPreferencesSchema, response: { status: 200, schema: v.NotificationPreferencesSchema } },
    { name: 'chatConnect', method: 'GET', path: '/v1/events/{eventId}/chat/ws', summary: 'WebSocket upgrade for the live room (messages, Q&A, polls as typed frames)', description: 'Transport: WebSocket. HTTP semantics only describe the upgrade handshake. Frame schemas are specified in docs/modules/MODULES.md.', auth: 'authenticated', response: { status: 200 } },
    { name: 'listMessages', method: 'GET', path: '/v1/events/{eventId}/chat/messages', summary: 'Message history (REST fallback)', auth: 'authenticated', query: v.ListMessagesQuery, response: { schema: v.ChatMessageSchema, list: true } },
    { name: 'postMessage', method: 'POST', path: '/v1/events/{eventId}/chat/messages', summary: 'Post a message (REST fallback; only registrants may post)', auth: 'authenticated', body: v.PostMessageBody, response: { schema: v.ChatMessageSchema } },
    { name: 'reportMessage', method: 'POST', path: '/v1/chat/messages/{messageId}/reports', summary: 'Report a message (creates an administration report)', auth: 'authenticated', body: v.ReportBody, response: { status: 202, schema: OkMessage } },
    { name: 'hideMessage', method: 'POST', path: '/v1/chat/messages/{messageId}/hide', summary: 'Moderate: hide a message', auth: org, response: { status: 200, schema: OkMessage } },
    { name: 'muteUser', method: 'POST', path: '/v1/events/{eventId}/chat/mutes', summary: 'Temporarily mute a user in this room', auth: org, ownership: ownEvent, body: v.MuteUserBody, response: { status: 200, schema: OkMessage } },
    { name: 'listQuestions', method: 'GET', path: '/v1/events/{eventId}/questions', summary: 'Q&A list', auth: 'authenticated', response: { schema: v.QuestionSchema, list: true } },
    { name: 'askQuestion', method: 'POST', path: '/v1/events/{eventId}/questions', summary: 'Ask a question', auth: 'authenticated', body: v.AskQuestionBody, response: { schema: v.QuestionSchema } },
    { name: 'upvoteQuestion', method: 'PUT', path: '/v1/questions/{questionId}/upvote', summary: 'Upvote (one per user)', auth: 'authenticated', response: { status: 200, schema: v.QuestionSchema } },
    { name: 'answerQuestion', method: 'POST', path: '/v1/questions/{questionId}/answer', summary: 'Answer', auth: org, body: v.AnswerQuestionBody, response: { status: 200, schema: v.QuestionSchema } },
    { name: 'createPoll', method: 'POST', path: '/v1/events/{eventId}/polls', summary: 'Create a poll', auth: org, ownership: ownEvent, body: v.CreatePollBody, response: { schema: v.PollSchema } },
    { name: 'listPolls', method: 'GET', path: '/v1/events/{eventId}/polls', summary: 'List polls with results', auth: 'authenticated', response: { schema: v.PollSchema, list: true } },
    { name: 'vote', method: 'POST', path: '/v1/polls/{pollId}/votes', summary: 'Vote (one per user)', auth: 'authenticated', body: v.VoteBody, response: { status: 200, schema: v.PollSchema } },
    { name: 'closePoll', method: 'POST', path: '/v1/polls/{pollId}/close', summary: 'Close a poll', auth: org, response: { status: 200, schema: v.PollSchema } },
  ],
});
