import { defineModule } from '@cep/shared';
import { OkMessage } from '@cep/validation';
import { ticketing as v } from '@cep/validation';

const org = { roles: ['organizer', 'admin'] } as const;
const ownEvent = { resource: 'event', param: 'eventId' } as const;

export const ticketingModule = defineModule({
  number: 5,
  id: 'ticketing',
  name: 'Registration & Smart QR Ticketing',
  routes: [
    { name: 'register', method: 'POST', path: '/v1/events/{eventId}/registrations', summary: 'Register; returns confirmed or waitlisted (capacity enforced atomically)', auth: { roles: ['student', 'faculty', 'volunteer', 'organizer'] }, body: v.RegisterForEventBody, response: { schema: v.RegistrationSchema } },
    { name: 'listMine', method: 'GET', path: '/v1/registrations/mine', summary: 'My registrations', auth: 'authenticated', response: { schema: v.RegistrationSchema, list: true } },
    { name: 'getRegistration', method: 'GET', path: '/v1/registrations/{registrationId}', summary: 'Registration status', auth: 'authenticated', ownership: { resource: 'registration', param: 'registrationId' }, response: { schema: v.RegistrationSchema } },
    { name: 'cancelRegistration', method: 'DELETE', path: '/v1/registrations/{registrationId}', summary: 'Cancel; revokes the ticket and promotes the next waitlisted registrant', auth: 'authenticated', ownership: { resource: 'registration', param: 'registrationId' }, response: { status: 200, schema: v.RegistrationSchema } },
    { name: 'listForEvent', method: 'GET', path: '/v1/events/{eventId}/registrations', summary: 'Registrations of an event', auth: org, ownership: ownEvent, query: v.ListRegistrationsQuery, response: { schema: v.RegistrationSchema, list: true } },
    { name: 'listMyTickets', method: 'GET', path: '/v1/tickets/mine', summary: 'My tickets (client caches these for offline display)', auth: 'authenticated', response: { schema: v.TicketSchema, list: true } },
    { name: 'getTicket', method: 'GET', path: '/v1/tickets/{ticketId}', summary: 'Ticket with signed QR token', auth: 'authenticated', ownership: { resource: 'ticket', param: 'ticketId' }, response: { schema: v.TicketSchema } },
    { name: 'revokeTicket', method: 'POST', path: '/v1/tickets/{ticketId}/revoke', summary: 'Revoke a ticket', auth: org, ownership: { resource: 'ticket', param: 'ticketId' }, body: v.RevokeTicketBody, response: { status: 200, schema: OkMessage } },
    { name: 'resendTicketEmail', method: 'POST', path: '/v1/tickets/{ticketId}/resend', summary: 'Re-send the ticket email', auth: 'authenticated', ownership: { resource: 'ticket', param: 'ticketId' }, response: { status: 202, schema: OkMessage } },
    { name: 'listWaitlist', method: 'GET', path: '/v1/events/{eventId}/waitlist', summary: 'Waitlist in promotion order', auth: org, ownership: ownEvent, response: { schema: v.RegistrationSchema, list: true } },
    { name: 'getVerificationKeys', method: 'GET', path: '/v1/events/{eventId}/ticket-verification-keys', summary: 'Public keys scanners use to verify QR signatures offline', auth: 'device', response: { schema: v.VerificationKeysSchema } },
    { name: 'getOfflineSnapshot', method: 'GET', path: '/v1/events/{eventId}/offline-snapshot', summary: 'Revocation list + admitted ticket types for the calling device', auth: 'device', response: { schema: v.OfflineSnapshotSchema } },
    { name: 'verify', method: 'POST', path: '/v1/ticket-verifications', summary: 'Online ticket verification (no attendance side effects)', auth: 'device', body: v.VerifyTicketBody, response: { status: 200, schema: v.VerifyTicketResult } },
  ],
});
