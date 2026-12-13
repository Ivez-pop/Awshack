import { z } from 'zod';
import { EventDetailSchema } from '@contracts/modules/events/schemas';
import { RegisterForEventBody, RegistrationSchema, TicketSchema } from '@contracts/modules/ticketing/schemas';
import { OkMessage } from '@contracts/shared/validation';
import type { ApiClient } from './client';

/** Registration and ticket calls (attendee side) plus event lookup/publish. */
export const registrationApi = (api: ApiClient) => ({
  getEvent: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}`, { schema: EventDetailSchema, signal }),
  register: (eventId: string, body: z.input<typeof RegisterForEventBody> = {}) =>
    api.request('POST', `/v1/events/${eventId}/registrations`, { body, schema: RegistrationSchema }),
  listRegistrations: (signal?: AbortSignal) => api.request('GET', '/v1/registrations/mine', { schema: z.array(RegistrationSchema), signal }),
  cancel: (registrationId: string) => api.request('DELETE', `/v1/registrations/${registrationId}`, { schema: RegistrationSchema }),
  listForEvent: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/registrations`, { query: { limit: 100 }, schema: z.array(RegistrationSchema), signal }),
  listWaitlist: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/waitlist`, { schema: z.array(RegistrationSchema), signal }),
  resendTicket: (ticketId: string) => api.request('POST', `/v1/tickets/${ticketId}/resend`, { schema: OkMessage }),
  listTickets: (signal?: AbortSignal) => api.request('GET', '/v1/tickets/mine', { schema: z.array(TicketSchema), signal }),
});
