// Boundaries: scanner clients (apps/scanner) -> gates (this module: devices, gates, scans, attendance)
//                                            -> ticketing (ticket validity). Gates never reads ticket tables.

export type TicketCheck =
  | { valid: true; ticketId: string; registrationId: string; ticketTypeId: string }
  | { valid: false; reason: 'expired' | 'revoked' | 'invalid_signature' | 'unknown_ticket' | 'wrong_event' };

/** Implemented by the ticketing module; keeps signature/revocation logic out of gate management. */
export interface TicketVerifier {
  check(eventId: string, qrToken: string): Promise<TicketCheck>;
}
