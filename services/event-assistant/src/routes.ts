import { defineModule } from '@cep/shared';
import { OkMessage } from '@cep/validation';
import { eventAssistant as v } from '@cep/validation';

const org = { roles: ['organizer', 'admin'] } as const;
const ownEvent = { resource: 'event', param: 'eventId' } as const;

export const eventAssistantModule = defineModule({
  number: 8,
  id: 'eventAssistant',
  name: 'Event-Specific AI Assistant & Knowledge Base',
  routes: [
    { name: 'startConversation', method: 'POST', path: '/v1/events/{eventId}/assistant/conversations', summary: 'Start a conversation scoped to one event', auth: 'authenticated', response: { schema: v.AssistantAnswer.pick({ conversationId: true }) } },
    { name: 'ask', method: 'POST', path: '/v1/events/{eventId}/assistant/conversations/{conversationId}/messages', summary: 'Ask a question; answer is grounded in this event\'s knowledge only', auth: 'authenticated', body: v.AskAssistantBody, response: { status: 200, schema: v.AssistantAnswer }, rateLimit: { max: 20, windowSeconds: 60 } },
    { name: 'feedback', method: 'POST', path: '/v1/assistant/messages/{messageId}/feedback', summary: 'Rate an answer', auth: 'authenticated', body: v.FeedbackBody, response: { status: 200, schema: OkMessage } },
    { name: 'listFaqs', method: 'GET', path: '/v1/events/{eventId}/faqs', summary: 'Approved FAQs', auth: 'public', response: { schema: v.FaqSchema, list: true } },
    { name: 'createFaq', method: 'POST', path: '/v1/events/{eventId}/faqs', summary: 'Create an FAQ', auth: org, ownership: ownEvent, body: v.FaqBody, response: { schema: v.FaqSchema } },
    { name: 'updateFaq', method: 'PATCH', path: '/v1/faqs/{faqId}', summary: 'Edit or approve/archive an FAQ', auth: org, body: v.UpdateFaqBody, response: { status: 200, schema: v.FaqSchema } },
    { name: 'listUnanswered', method: 'GET', path: '/v1/events/{eventId}/unanswered-questions', summary: 'Questions the assistant could not answer', auth: org, ownership: ownEvent, response: { schema: v.UnansweredQuestion, list: true } },
    { name: 'answerUnanswered', method: 'POST', path: '/v1/unanswered-questions/{questionId}/answer', summary: 'Answer; optionally publish as FAQ (which enters the knowledge base)', auth: org, body: v.AnswerUnansweredBody, response: { status: 200, schema: v.UnansweredQuestion } },
    { name: 'listKnowledgeVersions', method: 'GET', path: '/v1/events/{eventId}/knowledge/versions', summary: 'Knowledge versions of this event', auth: org, ownership: ownEvent, response: { schema: v.KnowledgeVersion, list: true } },
    { name: 'refreshKnowledge', method: 'POST', path: '/v1/events/{eventId}/knowledge/refresh', summary: 'Rebuild knowledge from confirmed event data, approved announcements and FAQs', auth: org, ownership: ownEvent, response: { status: 202, schema: v.KnowledgeVersion } },
  ],
});
