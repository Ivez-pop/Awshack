import type { z } from 'zod';
import type { HandlerMap } from '../../shared';
import type { InboxService } from './inbox-service';
import type { RoomsService } from './rooms-service';
import type * as s from './schemas';

type Q<T extends z.ZodType> = z.infer<T>;

/**
 * Operations this module implements. notifications.chatConnect (WebSocket) still answers 501. Also serves Module 02's
 * follow-preference route, because its only effect is on this module's per-organizer notification switches.
 */
export const NOTIFICATIONS_OPERATION_IDS = [
  'notifications.createAnnouncement', 'notifications.listAnnouncements', 'notifications.updateAnnouncement', 'notifications.publishAnnouncement', 'notifications.unpublishAnnouncement',
  'notifications.deleteAnnouncement', 'notifications.pinAnnouncement', 'notifications.unpinAnnouncement',
  'notifications.list', 'notifications.markRead', 'notifications.markAllRead', 'notifications.getPreferences', 'notifications.putPreferences',
  'notifications.listMessages', 'notifications.postMessage', 'notifications.deleteMessage', 'notifications.reportMessage', 'notifications.hideMessage',
  'notifications.muteUser',
  'notifications.listQuestions', 'notifications.askQuestion', 'notifications.upvoteQuestion', 'notifications.answerQuestion',
  'notifications.pinQuestion', 'notifications.unpinQuestion', 'notifications.hideQuestion', 'notifications.reportQuestion',
  'notifications.createPoll', 'notifications.listPolls', 'notifications.vote', 'notifications.openPoll', 'notifications.closePoll',
  'notifications.publishPollResults',
  'organizers.updateFollowPreferences',
] as const;

export function createNotificationHandlers(inbox: InboxService, rooms: RoomsService): HandlerMap {
  return {
    'notifications.createAnnouncement': ({ principal, params, body }) => rooms.createAnnouncement(principal, params.eventId!, body as Q<typeof s.CreateAnnouncementBody>),
    'notifications.listAnnouncements': ({ principal, params, query }) => rooms.listAnnouncements(principal, params.eventId!, query as Q<typeof s.ListAnnouncementsQuery>),
    'notifications.updateAnnouncement': ({ principal, params, body }) => rooms.updateAnnouncement(principal, params.announcementId!, body as Q<typeof s.UpdateAnnouncementBody>),
    'notifications.publishAnnouncement': ({ principal, params }) => rooms.publishAnnouncement(principal, params.announcementId!),
    'notifications.unpublishAnnouncement': ({ principal, params }) => rooms.unpublishAnnouncement(principal, params.announcementId!),
    'notifications.deleteAnnouncement': ({ principal, params }) => rooms.deleteAnnouncement(principal, params.announcementId!),
    'notifications.pinAnnouncement': ({ principal, params }) => rooms.pinAnnouncement(principal, params.announcementId!, true),
    'notifications.unpinAnnouncement': ({ principal, params }) => rooms.pinAnnouncement(principal, params.announcementId!, false),

    'notifications.list': ({ principal, query }) => inbox.list(principal, query as Q<typeof s.ListNotificationsQuery>),
    'notifications.markRead': ({ principal, params }) => inbox.markRead(principal, params.notificationId!),
    'notifications.markAllRead': ({ principal }) => inbox.markAllRead(principal),
    'notifications.getPreferences': ({ principal }) => inbox.preferences(principal),
    'notifications.putPreferences': ({ principal, body }) => inbox.putPreferences(principal, body as Q<typeof s.NotificationPreferencesBody>),
    'organizers.updateFollowPreferences': ({ principal, params, body }) =>
      inbox.updateFollow(principal, params.organizerId!, body as { notifyEmail?: boolean; notifyInApp?: boolean }),

    'notifications.listMessages': ({ principal, params, query }) => rooms.listMessages(principal, params.eventId!, query as Q<typeof s.ListMessagesQuery>),
    'notifications.postMessage': ({ principal, params, body }) => rooms.postMessage(principal, params.eventId!, (body as Q<typeof s.PostMessageBody>).body),
    'notifications.deleteMessage': ({ principal, params }) => rooms.deleteMessage(principal, params.messageId!),
    'notifications.reportMessage': ({ principal, params, body }) => rooms.reportMessage(principal, params.messageId!, (body as Q<typeof s.ReportBody>).reason),
    'notifications.hideMessage': ({ principal, params }) => rooms.hideMessage(principal, params.messageId!),
    'notifications.muteUser': ({ principal, params, body }) => rooms.muteUser(principal, params.eventId!, body as Q<typeof s.MuteUserBody>),

    'notifications.listQuestions': ({ principal, params, query }) => rooms.listQuestions(principal, params.eventId!, query as Q<typeof s.ListQuestionsQuery>),
    'notifications.askQuestion': ({ principal, params, body }) => rooms.askQuestion(principal, params.eventId!, (body as Q<typeof s.AskQuestionBody>).body),
    'notifications.upvoteQuestion': ({ principal, params }) => rooms.upvoteQuestion(principal, params.questionId!),
    'notifications.answerQuestion': ({ principal, params, body }) => rooms.answerQuestion(principal, params.questionId!, (body as Q<typeof s.AnswerQuestionBody>).answer),
    'notifications.pinQuestion': ({ principal, params }) => rooms.pinQuestion(principal, params.questionId!, true),
    'notifications.unpinQuestion': ({ principal, params }) => rooms.pinQuestion(principal, params.questionId!, false),
    'notifications.hideQuestion': ({ principal, params }) => rooms.hideQuestion(principal, params.questionId!),
    'notifications.reportQuestion': ({ principal, params, body }) => rooms.reportQuestion(principal, params.questionId!, (body as Q<typeof s.ReportBody>).reason),

    'notifications.createPoll': ({ principal, params, body }) => rooms.createPoll(principal, params.eventId!, body as Q<typeof s.CreatePollBody>),
    'notifications.listPolls': ({ principal, params, query }) => rooms.listPolls(principal, params.eventId!, query as Q<typeof s.ListPollsQuery>),
    'notifications.vote': ({ principal, params, body }) => rooms.vote(principal, params.pollId!, (body as Q<typeof s.VoteBody>).optionId),
    'notifications.openPoll': ({ principal, params }) => rooms.openPoll(principal, params.pollId!),
    'notifications.closePoll': ({ principal, params }) => rooms.closePoll(principal, params.pollId!),
    'notifications.publishPollResults': ({ principal, params }) => rooms.publishPollResults(principal, params.pollId!),
  };
}
