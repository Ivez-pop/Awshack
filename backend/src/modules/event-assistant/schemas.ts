import { z } from 'zod';
import { FAQ_STATUSES, UNANSWERED_STATUSES, KNOWLEDGE_SOURCE_KINDS, KNOWLEDGE_VERSION_STATUSES } from '../../shared/types';
import { IdSchema, IsoDateTime } from '../../shared/validation';

export const FaqSchema = z.object({ id: IdSchema, eventId: IdSchema, question: z.string(), answer: z.string(), status: z.enum(FAQ_STATUSES) });
export const FaqBody = z.object({ question: z.string().trim().min(3).max(300), answer: z.string().trim().min(1).max(3000) });
export const UpdateFaqBody = FaqBody.partial().extend({ status: z.enum(FAQ_STATUSES).optional() });

export const AskAssistantBody = z.object({ message: z.string().trim().min(1).max(1000) });
export const AssistantAnswer = z.object({
  messageId: IdSchema,
  conversationId: IdSchema,
  answer: z.string().nullable(), // null when the question is unknown
  answered: z.boolean(),
  citations: z.array(z.object({ documentId: IdSchema, sourceKind: z.enum(KNOWLEDGE_SOURCE_KINDS), title: z.string() })),
  forwardedToOrganizer: z.boolean(),
});
export const FeedbackBody = z.object({ helpful: z.boolean() });

export const UnansweredQuestion = z.object({
  id: IdSchema, question: z.string(), status: z.enum(UNANSWERED_STATUSES), askedAt: IsoDateTime,
});
export const AnswerUnansweredBody = z.object({ answer: z.string().trim().min(1).max(3000), publishAsFaq: z.boolean().default(false) });
export const KnowledgeVersion = z.object({
  id: IdSchema, version: z.number().int(), status: z.enum(KNOWLEDGE_VERSION_STATUSES), documentCount: z.number().int(), createdAt: IsoDateTime,
});
