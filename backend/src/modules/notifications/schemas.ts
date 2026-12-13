import { z } from 'zod';
import { CHAT_MESSAGE_STATUSES, NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS, POLL_STATUSES } from '../../shared/types';
import { IdSchema, IsoDateTime, PaginationQuery, UserIdSchema } from '../../shared/validation';

export const AnnouncementSchema = z.object({
  id: IdSchema, eventId: IdSchema, title: z.string(), body: z.string(), pinned: z.boolean(), createdAt: IsoDateTime,
});
export const CreateAnnouncementBody = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
  notifyRegistrants: z.boolean().default(true),
});
export const NotificationSchema = z.object({
  id: IdSchema, category: z.enum(NOTIFICATION_CATEGORIES), title: z.string(), body: z.string(),
  eventId: IdSchema.nullable(), readAt: IsoDateTime.nullable(), createdAt: IsoDateTime,
});
export const ListNotificationsQuery = PaginationQuery.extend({ unreadOnly: z.coerce.boolean().optional() });
export const NotificationPreferencesSchema = z.object({
  preferences: z.array(z.object({ category: z.enum(NOTIFICATION_CATEGORIES), channel: z.enum(NOTIFICATION_CHANNELS), enabled: z.boolean() })),
});

export const ChatMessageSchema = z.object({
  id: IdSchema, eventId: IdSchema, userId: UserIdSchema, displayName: z.string(), body: z.string(),
  status: z.enum(CHAT_MESSAGE_STATUSES), createdAt: IsoDateTime,
});
export const PostMessageBody = z.object({ body: z.string().trim().min(1).max(1000) });
export const ListMessagesQuery = PaginationQuery.extend({ before: IsoDateTime.optional() });
export const ReportBody = z.object({ reason: z.string().trim().min(3).max(1000) });
export const MuteUserBody = z.object({ userId: UserIdSchema, minutes: z.number().int().min(1).max(60 * 24 * 7) });

export const QuestionSchema = z.object({
  id: IdSchema, body: z.string(), upvotes: z.number().int(), answer: z.string().nullable(), createdAt: IsoDateTime,
});
export const AskQuestionBody = z.object({ body: z.string().trim().min(3).max(500) });
export const AnswerQuestionBody = z.object({ answer: z.string().trim().min(1).max(2000) });

export const PollSchema = z.object({
  id: IdSchema, question: z.string(), status: z.enum(POLL_STATUSES),
  options: z.array(z.object({ id: IdSchema, label: z.string(), votes: z.number().int() })),
});
export const CreatePollBody = z.object({
  question: z.string().trim().min(3).max(300),
  options: z.array(z.string().trim().min(1).max(100)).min(2).max(10),
});
export const VoteBody = z.object({ optionId: IdSchema });
