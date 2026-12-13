import { z } from 'zod';
import { REGISTRATION_STATUSES, TICKET_STATUSES } from '../../shared/types';
import { IdSchema, IsoDateTime, PaginationQuery } from '../../shared/validation';

/** This deployment has one implicit ticket type; omit the field (or send GENERAL_TICKET_TYPE_ID). */
export const GENERAL_TICKET_TYPE_ID = '00000000-0000-4000-8000-000000000000';
/** QR tokens issued before ticket types existed carry tt 'general'; that is the one implicit type. */
export const ticketTypeIdOf = (tt: string) => (tt === 'general' ? GENERAL_TICKET_TYPE_ID : tt);
export const RegisterForEventBody = z.object({ ticketTypeId: IdSchema.optional() });
export const RegistrationSchema = z.object({
  id: IdSchema, eventId: IdSchema, ticketTypeId: IdSchema,
  status: z.enum(REGISTRATION_STATUSES),
  waitlistPosition: z.number().int().nullable(),
  ticketId: IdSchema.nullable(),
  createdAt: IsoDateTime,
});
export const TicketSchema = z.object({
  id: IdSchema, eventId: IdSchema, registrationId: IdSchema, ticketTypeId: IdSchema,
  status: z.enum(TICKET_STATUSES),
  expiresAt: IsoDateTime,
  qrToken: z.string(), // signed token, see packages/shared/src/ticket-token.ts
  eventTitle: z.string().optional(),
  homeGate: z.object({ id: IdSchema, name: z.string() }).nullable().optional(), // gate the holder is directed to; null until the event has gates
});
export const RevokeTicketBody = z.object({ reason: z.string().trim().min(3).max(500) });
export const ListRegistrationsQuery = PaginationQuery.extend({ status: z.enum(REGISTRATION_STATUSES).optional() });
export const VerificationKeysSchema = z.object({
  keys: z.array(z.object({ kid: z.string(), algorithm: z.literal('Ed25519'), publicKey: z.string(), notAfter: IsoDateTime.nullable() })),
});
export const VerifyTicketBody = z.object({ qrToken: z.string().min(20).max(4096), gateId: IdSchema });
export const VerifyTicketResult = z.object({
  valid: z.boolean(),
  reason: z.enum(['expired', 'revoked', 'invalid_signature', 'unknown_ticket', 'wrong_event', 'wrong_gate']).optional(),
  ticketId: IdSchema.optional(),
  holder: z.object({ displayName: z.string() }).optional(),
});
export const OfflineSnapshotSchema = z.object({
  eventId: IdSchema, generatedAt: IsoDateTime,
  revokedTicketIds: z.array(IdSchema),
  allowedTicketTypeIds: z.array(IdSchema), // ticket types admitted at the calling device's gate
  keys: VerificationKeysSchema.shape.keys,
});
