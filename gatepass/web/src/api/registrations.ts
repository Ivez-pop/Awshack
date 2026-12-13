import { z } from 'zod';
import { EventSchema } from '@contracts/modules/events/schemas';
import { RegisterForEventBody, RegistrationSchema, TicketSchema } from '@contracts/modules/ticketing/schemas';
import type { ApiClient } from './client';

/** Registration and ticket calls (attendee side) plus event lookup/publish. */
export const registrationApi = (api: ApiClient) => ({
  getEvent: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}`, { schema: EventSchema, signal }),
  publishEvent: (eventId: string) => api.request('POST', `/v1/events/${eventId}/publish`, { schema: EventSchema }),
  register: (eventId: string, body: z.input<typeof RegisterForEventBody> = {}) =>
    api.request('POST', `/v1/events/${eventId}/registrations`, { body, schema: RegistrationSchema }),
  listRegistrations: (signal?: AbortSignal) => api.request('GET', '/v1/registrations/mine', { schema: z.array(RegistrationSchema), signal }),
  cancel: (registrationId: string) => api.request('DELETE', `/v1/registrations/${registrationId}`, { schema: RegistrationSchema }),
  listTickets: (signal?: AbortSignal) => api.request('GET', '/v1/tickets/mine', { schema: z.array(TicketSchema), signal }),
});
