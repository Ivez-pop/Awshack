import { defineModule } from '../../shared';
import { OkMessage } from '../../shared/validation';
import * as v from './schemas';

const org = { roles: ['organizer', 'admin'] } as const;
// Event-level permissions are checked in the service from the database (organizer membership, faculty assignment,
// confirmed registration); anything outside the caller's events answers 404. See docs/modules/MODULES.md, Module 07.
const MANAGE = 'Organizer members of the event\'s organizer, and admins.';
const READ = 'Confirmed registrants, faculty assigned to the event, organizer members and admins.';
const PARTICIPATE = 'Confirmed registrants, organizer members and admins.';
const writes = { max: 30, windowSeconds: 60 };

export const notificationsModule = defineModule({
  number: 7,
  id: 'notifications',
  name: 'Event Communication & Notifications',
  routes: [
    // announcements
    { name: 'createAnnouncement', method: 'POST', path: '/v1/events/{eventId}/announcements', summary: 'Create an announcement (published now, or kept as a draft)', description: `${MANAGE} Publishing with notifyRegistrants notifies confirmed registrants in-app and by email, subject to their preferences.`, auth: org, body: v.CreateAnnouncementBody, response: { schema: v.AnnouncementSchema }, rateLimit: writes },
    { name: 'listAnnouncements', method: 'GET', path: '/v1/events/{eventId}/announcements', summary: 'List announcements (pinned first, then newest)', description: `Published announcements of published, completed or cancelled events are public. ${READ} also see them for other events; organizer members and admins also see drafts.`, auth: 'public', query: v.ListAnnouncementsQuery, response: { schema: v.AnnouncementSchema, list: true } },
    { name: 'updateAnnouncement', method: 'PATCH', path: '/v1/announcements/{announcementId}', summary: 'Edit an announcement (does not notify again)', description: MANAGE, auth: org, body: v.UpdateAnnouncementBody, response: { status: 200, schema: v.AnnouncementSchema } },
    { name: 'publishAnnouncement', method: 'POST', path: '/v1/announcements/{announcementId}/publish', summary: 'Publish a draft (idempotent)', description: MANAGE, auth: org, response: { status: 200, schema: v.AnnouncementSchema } },
    { name: 'unpublishAnnouncement', method: 'POST', path: '/v1/announcements/{announcementId}/unpublish', summary: 'Return a published announcement to draft (notifications already sent are not withdrawn)', description: MANAGE, auth: org, response: { status: 200, schema: v.AnnouncementSchema } },
    { name: 'deleteAnnouncement', method: 'DELETE', path: '/v1/announcements/{announcementId}', summary: 'Delete an announcement', description: MANAGE, auth: org, response: { status: 200, schema: OkMessage } },
    { name: 'pinAnnouncement', method: 'PUT', path: '/v1/announcements/{announcementId}/pin', summary: 'Pin', description: MANAGE, auth: org, response: { status: 200, schema: v.AnnouncementSchema } },
    { name: 'unpinAnnouncement', method: 'DELETE', path: '/v1/announcements/{announcementId}/pin', summary: 'Unpin', description: MANAGE, auth: org, response: { status: 200, schema: v.AnnouncementSchema } },
    // notifications and preferences
    { name: 'list', method: 'GET', path: '/v1/notifications', summary: 'My in-app notifications (newest first)', auth: 'authenticated', query: v.ListNotificationsQuery, response: { schema: v.NotificationSchema, list: true } },
    { name: 'markRead', method: 'POST', path: '/v1/notifications/{notificationId}/read', summary: 'Mark one as read', auth: 'authenticated', response: { status: 200, schema: OkMessage } },
    { name: 'markAllRead', method: 'POST', path: '/v1/notifications/read-all', summary: 'Mark all as read', auth: 'authenticated', response: { status: 200, schema: OkMessage } },
    { name: 'getPreferences', method: 'GET', path: '/v1/users/me/notification-preferences', summary: 'Get notification preferences', auth: 'authenticated', response: { schema: v.NotificationPreferencesSchema } },
    { name: 'putPreferences', method: 'PUT', path: '/v1/users/me/notification-preferences', summary: 'Change notification preferences (listed entries only)', description: 'Disabling a mandatory category (registration, event_update) answers 422.', auth: 'authenticated', body: v.NotificationPreferencesBody, response: { status: 200, schema: v.NotificationPreferencesSchema } },
    // chat
    { name: 'chatConnect', method: 'GET', path: '/v1/events/{eventId}/chat/ws', summary: 'WebSocket upgrade for the live room (messages, Q&A, polls as typed frames)', description: 'Transport: WebSocket. Not implemented yet (planned: API Gateway WebSocket API); clients poll GET .../chat/messages?after=. Frame contract: docs/modules/MODULES.md.', auth: 'authenticated', response: { status: 200 } },
    { name: 'listMessages', method: 'GET', path: '/v1/events/{eventId}/chat/messages', summary: 'Message history, newest first', description: READ, auth: 'authenticated', query: v.ListMessagesQuery, response: { schema: v.ChatMessageSchema, list: true } },
    { name: 'postMessage', method: 'POST', path: '/v1/events/{eventId}/chat/messages', summary: 'Post a message', description: `${PARTICIPATE} Only while the event is published (rooms are read-only once it is completed or cancelled); muted users answer 403; more than 10 messages in 30 s per participant answers 429.`, auth: 'authenticated', body: v.PostMessageBody, response: { schema: v.ChatMessageSchema }, rateLimit: writes },
    { name: 'deleteMessage', method: 'DELETE', path: '/v1/chat/messages/{messageId}', summary: 'Delete a message (its author, or a moderator)', auth: 'authenticated', response: { status: 200, schema: OkMessage } },
    { name: 'reportMessage', method: 'POST', path: '/v1/chat/messages/{messageId}/reports', summary: 'Report a message (creates an administration report; one open report per user)', description: READ, auth: 'authenticated', body: v.ReportBody, response: { status: 202, schema: OkMessage }, rateLimit: { max: 10, windowSeconds: 60 } },
    { name: 'hideMessage', method: 'POST', path: '/v1/chat/messages/{messageId}/hide', summary: 'Moderate: hide a message', description: MANAGE, auth: org, response: { status: 200, schema: OkMessage } },
    { name: 'muteUser', method: 'POST', path: '/v1/events/{eventId}/chat/mutes', summary: 'Temporarily mute a user in this room', description: MANAGE, auth: org, body: v.MuteUserBody, response: { status: 200, schema: OkMessage } },
    // Q&A
    { name: 'listQuestions', method: 'GET', path: '/v1/events/{eventId}/questions', summary: 'Q&A list (pinned first, then newest)', description: `${READ} Hidden questions are listed for moderators only.`, auth: 'authenticated', query: v.ListQuestionsQuery, response: { schema: v.QuestionSchema, list: true } },
    { name: 'askQuestion', method: 'POST', path: '/v1/events/{eventId}/questions', summary: 'Ask a question', description: `${PARTICIPATE} Only while the event is published; more than 5 questions in 10 minutes per participant answers 429.`, auth: 'authenticated', body: v.AskQuestionBody, response: { schema: v.QuestionSchema }, rateLimit: { max: 10, windowSeconds: 60 } },
    { name: 'upvoteQuestion', method: 'PUT', path: '/v1/questions/{questionId}/upvote', summary: 'Upvote (one per user, idempotent)', description: PARTICIPATE, auth: 'authenticated', response: { status: 200, schema: v.QuestionSchema } },
    { name: 'answerQuestion', method: 'POST', path: '/v1/questions/{questionId}/answer', summary: 'Answer (or replace the answer)', description: MANAGE, auth: org, body: v.AnswerQuestionBody, response: { status: 200, schema: v.QuestionSchema } },
    { name: 'pinQuestion', method: 'PUT', path: '/v1/questions/{questionId}/pin', summary: 'Pin (highlight) a question and its answer', description: MANAGE, auth: org, response: { status: 200, schema: v.QuestionSchema } },
    { name: 'unpinQuestion', method: 'DELETE', path: '/v1/questions/{questionId}/pin', summary: 'Unpin', description: MANAGE, auth: org, response: { status: 200, schema: v.QuestionSchema } },
    { name: 'hideQuestion', method: 'POST', path: '/v1/questions/{questionId}/hide', summary: 'Moderate: hide a question', description: MANAGE, auth: org, response: { status: 200, schema: OkMessage } },
    { name: 'reportQuestion', method: 'POST', path: '/v1/questions/{questionId}/reports', summary: 'Report a question or its answer (creates an administration report)', description: READ, auth: 'authenticated', body: v.ReportBody, response: { status: 202, schema: OkMessage }, rateLimit: { max: 10, windowSeconds: 60 } },
    // polls
    { name: 'createPoll', method: 'POST', path: '/v1/events/{eventId}/polls', summary: 'Create a poll (draft, or open at once)', description: MANAGE, auth: org, body: v.CreatePollBody, response: { schema: v.PollSchema } },
    { name: 'listPolls', method: 'GET', path: '/v1/events/{eventId}/polls', summary: 'List polls; counts only where the poll\'s result setting allows', description: `${READ} Drafts are listed for organizer members and admins only.`, auth: 'authenticated', query: v.ListPollsQuery, response: { schema: v.PollSchema, list: true } },
    { name: 'vote', method: 'POST', path: '/v1/polls/{pollId}/votes', summary: 'Vote, or change your vote (one per user)', description: 'Confirmed registrants of the event, while the poll is open.', auth: 'authenticated', body: v.VoteBody, response: { status: 200, schema: v.PollSchema }, rateLimit: writes },
    { name: 'openPoll', method: 'POST', path: '/v1/polls/{pollId}/open', summary: 'Open a draft poll', description: MANAGE, auth: org, response: { status: 200, schema: v.PollSchema } },
    { name: 'closePoll', method: 'POST', path: '/v1/polls/{pollId}/close', summary: 'Close a poll', description: MANAGE, auth: org, response: { status: 200, schema: v.PollSchema } },
    { name: 'publishPollResults', method: 'POST', path: '/v1/polls/{pollId}/results/publish', summary: 'Make results visible to participants', description: MANAGE, auth: org, response: { status: 200, schema: v.PollSchema } },
  ],
});
