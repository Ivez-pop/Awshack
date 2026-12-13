import { z } from 'zod';
import { CHAT_MESSAGE_STATUSES, NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS, POLL_STATUSES } from '../../shared/types';
import { IdSchema, IsoDateTime, PaginationQuery, UserIdSchema } from '../../shared/validation';

/**
 * Transactional notifications (registration confirmed/cancelled; date, time or venue changed, postponed or cancelled for registrants)
 * are always delivered in-app and by email. Preferences only govern the other categories.
 */
export const MANDATORY_CATEGORIES: readonly (typeof NOTIFICATION_CATEGORIES)[number][] = ['registration', 'event_update'];

// ---- announcements ---------------------------------------------------------------------------------------------
export const ANNOUNCEMENT_STATUSES = ['draft', 'published'] as const;
export const AnnouncementSchema = z.object({
  id: IdSchema, eventId: IdSchema, title: z.string(), body: z.string(), status: z.enum(ANNOUNCEMENT_STATUSES), pinned: z.boolean(),
  notifyRegistrants: z.boolean(), createdAt: IsoDateTime, updatedAt: IsoDateTime, publishedAt: IsoDateTime.nullable(),
});
export const CreateAnnouncementBody = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
  notifyRegistrants: z.boolean().default(true),
  /** false keeps it as a draft that only the organizer's members can see. */
  publish: z.boolean().default(true),
  pinned: z.boolean().default(false),
});
export const UpdateAnnouncementBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().trim().min(1).max(5000).optional(),
  notifyRegistrants: z.boolean().optional(),
}).refine((b) => b.title !== undefined || b.body !== undefined || b.notifyRegistrants !== undefined, { message: 'Nothing to update.' });
export const ListAnnouncementsQuery = PaginationQuery.extend({
  status: z.enum(ANNOUNCEMENT_STATUSES).optional(),
  pinned: z.stringbool().optional(),
});

// ---- notifications ----------------------------------------------------------------------------------------------
export const NotificationSchema = z.object({
  id: IdSchema, category: z.enum(NOTIFICATION_CATEGORIES), title: z.string(), body: z.string(),
  eventId: IdSchema.nullable(), readAt: IsoDateTime.nullable(), createdAt: IsoDateTime,
});
export const ListNotificationsQuery = PaginationQuery.extend({ unreadOnly: z.stringbool().optional() });
const PreferenceItem = z.object({ category: z.enum(NOTIFICATION_CATEGORIES), channel: z.enum(NOTIFICATION_CHANNELS), enabled: z.boolean() });
export const NotificationPreferencesBody = z.object({
  preferences: z.array(PreferenceItem).max(NOTIFICATION_CATEGORIES.length * NOTIFICATION_CHANNELS.length),
}).refine((b) => new Set(b.preferences.map((p) => `${p.category}/${p.channel}`)).size === b.preferences.length, {
  message: 'Each category and channel may appear once.',
});
export const NotificationPreferencesSchema = z.object({
  /** Every category and channel; `enabled` defaults to true until the user changes it. Mandatory ones cannot be disabled. */
  preferences: z.array(PreferenceItem.extend({ mandatory: z.boolean() })),
  /** Per-organizer switches of the organizers the user follows (change them with PATCH /v1/organizers/{organizerId}/follow). */
  organizers: z.array(z.object({ organizerId: IdSchema, name: z.string(), notifyEmail: z.boolean(), notifyInApp: z.boolean() })),
});

// ---- chat ------------------------------------------------------------------------------------------------------
export const ChatMessageSchema = z.object({
  id: IdSchema, eventId: IdSchema, userId: UserIdSchema, displayName: z.string(),
  /** Empty when the message is deleted, or hidden by a moderator (moderators still see hidden text). */
  body: z.string(),
  status: z.enum(CHAT_MESSAGE_STATUSES), createdAt: IsoDateTime,
});
export const PostMessageBody = z.object({ body: z.string().trim().min(1).max(1000) });
export const ListMessagesQuery = PaginationQuery.extend({
  before: IsoDateTime.optional(),
  /** Only messages newer than this; lets a client poll for new messages. */
  after: IsoDateTime.optional(),
});
export const ReportBody = z.object({ reason: z.string().trim().min(3).max(1000) });
export const MuteUserBody = z.object({ userId: UserIdSchema, minutes: z.number().int().min(1).max(60 * 24 * 7) });

// ---- Q&A -------------------------------------------------------------------------------------------------------
export const QUESTION_STATUSES = ['visible', 'hidden', 'deleted'] as const;
export const QuestionSchema = z.object({
  id: IdSchema, eventId: IdSchema, body: z.string(), status: z.enum(QUESTION_STATUSES), pinned: z.boolean(),
  upvotes: z.number().int(), upvotedByMe: z.boolean(),
  answer: z.string().nullable(), answeredAt: IsoDateTime.nullable(), createdAt: IsoDateTime,
});
export const ListQuestionsQuery = PaginationQuery.extend({ answered: z.stringbool().optional() });
export const AskQuestionBody = z.object({ body: z.string().trim().min(3).max(500) });
export const AnswerQuestionBody = z.object({ answer: z.string().trim().min(1).max(2000) });

// ---- polls -----------------------------------------------------------------------------------------------------
/** live: counts visible while open; after_close: once closed; manual: only after the organizer publishes them. */
export const RESULTS_VISIBILITY = ['live', 'after_close', 'manual'] as const;
export const PollSchema = z.object({
  id: IdSchema, eventId: IdSchema, question: z.string(), status: z.enum(POLL_STATUSES), resultsVisibility: z.enum(RESULTS_VISIBILITY),
  resultsVisible: z.boolean(),
  /** null while results are not visible to the caller. */
  totalVotes: z.number().int().nullable(),
  options: z.array(z.object({ id: IdSchema, label: z.string(), votes: z.number().int().nullable() })),
  myOptionId: IdSchema.nullable(),
  openedAt: IsoDateTime.nullable(), closedAt: IsoDateTime.nullable(), createdAt: IsoDateTime,
});
export const CreatePollBody = z.object({
  question: z.string().trim().min(3).max(300),
  options: z.array(z.string().trim().min(1).max(100)).min(2).max(10)
    .refine((o) => new Set(o.map((x) => x.toLowerCase())).size === o.length, { message: 'Options must be different.' }),
  resultsVisibility: z.enum(RESULTS_VISIBILITY).default('live'),
  /** false creates a draft that participants cannot see until it is opened. */
  open: z.boolean().default(false),
});
export const ListPollsQuery = PaginationQuery;
export const VoteBody = z.object({ optionId: IdSchema });
