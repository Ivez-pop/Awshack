import type { SignBytes } from '../../shared';

/**
 * Holds the signing key. The production adapter calls AWS KMS Sign (asymmetric Ed25519, key policy
 * restricted to the ticketing role); the private key is never exportable. Tests use an in-memory key.
 */
export interface TicketSigner {
  readonly kid: string;
  sign: SignBytes;
  publicKeyRaw(): Promise<Uint8Array>;
}

export interface TicketMailer {
  sendTicket(input: { to: string; ticketId: string; eventTitle: string; qrToken: string; recipientName?: string }): Promise<void>;
}

/** Emitted via the outbox (shared/outbox.ts) in the registration transaction; notifications (07) subscribe. */
export type RegistrationDomainEvent =
  | { type: 'registration.confirmed'; registrationId: string; eventId: string }
  | { type: 'registration.cancelled'; registrationId: string; eventId: string };

export interface TicketingService {
  register(userId: string, eventId: string, ticketTypeId: string): Promise<{ status: 'confirmed' | 'waitlisted' }>;
  cancel(userId: string, registrationId: string): Promise<void>;
  verify(deviceId: string, qrToken: string, gateId: string): Promise<{ valid: boolean; reason?: string }>;
}
