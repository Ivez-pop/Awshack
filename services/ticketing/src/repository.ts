import type { ticketing } from '@cep/validation';
import type { z } from 'zod';

type Registration = z.infer<typeof ticketing.RegistrationSchema>;

export type RegisterOutcome =
  | { kind: 'confirmed'; registration: Registration }
  | { kind: 'waitlisted'; registration: Registration }
  | { kind: 'already_registered'; registration: Registration };

export interface RegistrationRepository {
  /**
   * Must run in ONE transaction and claim capacity with a conditional UPDATE:
   *   UPDATE ticket_types SET registered_count = registered_count + 1
   *    WHERE id = $1 AND registered_count < capacity RETURNING id;
   * zero rows => waitlist. Never SELECT-then-UPDATE. See docs/database/DATABASE_DESIGN.md.
   */
  registerAtomically(input: { eventId: string; ticketTypeId: string; userId: string; idempotencyKey?: string }): Promise<RegisterOutcome>;
  /** Frees the seat and promotes the head of the waitlist in the same transaction. */
  cancel(registrationId: string): Promise<{ promoted: Registration | null }>;
  findById(id: string): Promise<Registration | null>;
}

export interface TicketRepository {
  issue(registrationId: string, expiresAt: Date, kid: string): Promise<{ ticketId: string }>;
  revoke(ticketId: string, reason: string, revokedBy: string): Promise<void>;
  listRevokedIds(eventId: string): Promise<string[]>;
}
