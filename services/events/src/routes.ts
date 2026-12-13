import { defineModule } from '@cep/shared';
import { OkMessage, SignedUploadUrl } from '@cep/validation';
import { events as v } from '@cep/validation';

const owner = { roles: ['organizer', 'admin'] } as const;
const own = { resource: 'event', param: 'eventId' } as const;

export const eventsModule = defineModule({
  number: 3,
  id: 'events',
  name: 'Event Management & Publishing',
  routes: [
    { name: 'create', method: 'POST', path: '/v1/events', summary: 'Create a draft event', auth: { roles: ['organizer'] }, body: v.CreateEventBody, response: { schema: v.EventSchema } },
    { name: 'list', method: 'GET', path: '/v1/events', summary: 'Discover published events (search + filters)', auth: 'public', query: v.ListEventsQuery, response: { schema: v.EventSchema, list: true } },
    { name: 'listManaged', method: 'GET', path: '/v1/events/managed', summary: 'Events I can manage (any status)', auth: owner, response: { schema: v.EventSchema, list: true } },
    { name: 'get', method: 'GET', path: '/v1/events/{eventId}', summary: 'Get an event (unpublished events visible to managers only)', auth: 'public', response: { schema: v.EventSchema } },
    { name: 'update', method: 'PATCH', path: '/v1/events/{eventId}', summary: 'Edit an event (optimistic concurrency via expectedVersion)', auth: owner, ownership: own, body: v.UpdateEventBody, response: { status: 200, schema: v.EventSchema } },
    { name: 'submitForApproval', method: 'POST', path: '/v1/events/{eventId}/submit', summary: 'Submit a draft for admin approval', auth: owner, ownership: own, response: { status: 200, schema: v.EventSchema } },
    { name: 'publish', method: 'POST', path: '/v1/events/{eventId}/publish', summary: 'Publish an approved event', auth: owner, ownership: own, response: { status: 200, schema: v.EventSchema } },
    { name: 'cancel', method: 'POST', path: '/v1/events/{eventId}/cancel', summary: 'Cancel an event and notify registrants', auth: owner, ownership: own, body: v.CancelEventBody, response: { status: 200, schema: v.EventSchema } },
    { name: 'putSchedule', method: 'PUT', path: '/v1/events/{eventId}/schedule', summary: 'Replace the schedule', auth: owner, ownership: own, body: v.ScheduleBody, response: { status: 200, schema: OkMessage } },
    { name: 'putTicketTypes', method: 'PUT', path: '/v1/events/{eventId}/ticket-types', summary: 'Replace ticket types, capacities and eligibility', auth: owner, ownership: own, body: v.TicketTypesBody, response: { status: 200, schema: OkMessage } },
    { name: 'createAssetUploadUrl', method: 'POST', path: '/v1/events/{eventId}/assets/upload-url', summary: 'Signed upload URL for a poster or banner', auth: owner, ownership: own, body: v.AssetUploadBody, response: { schema: SignedUploadUrl } },
    { name: 'importParticipants', method: 'POST', path: '/v1/events/{eventId}/participants/import', summary: 'Import participants from an uploaded CSV (dry run by default)', auth: owner, ownership: own, body: v.ParticipantImportBody, response: { status: 200, schema: v.ParticipantImportReport } },
    { name: 'listParticipants', method: 'GET', path: '/v1/events/{eventId}/participants', summary: 'List participants', auth: owner, ownership: own, response: { schema: v.ParticipantSchema, list: true } },
  ],
});
