import type { gates } from '@cep/validation';
import type { z } from 'zod';

type Scan = z.infer<typeof gates.ScanSubmission>;
type Outcome = z.infer<typeof gates.ScanOutcome>;

export interface GateRepository {
  create(eventId: string, input: z.infer<typeof gates.CreateGateBody>): Promise<z.infer<typeof gates.GateSchema>>;
  listByEvent(eventId: string): Promise<z.infer<typeof gates.GateSchema>[]>;
  setTicketTypes(gateId: string, ticketTypeIds: string[]): Promise<void>;
  assignVolunteer(gateId: string, userId: string, assignedBy: string): Promise<void>;
  isVolunteerAssigned(gateId: string, userId: string): Promise<boolean>;
}

export interface DeviceRepository {
  createEnrollmentCode(gateId: string, codeHash: string, expiresAt: Date): Promise<void>;
  /** Marks the code used in the same statement that reads it, so a code works at most once. */
  consumeEnrollmentCode(codeHash: string): Promise<{ gateId: string; eventId: string } | null>;
  create(input: { gateId: string; eventId: string; name: string; publicKey: string; tokenHash: string }): Promise<{ deviceId: string }>;
  findByTokenHash(tokenHash: string): Promise<{ deviceId: string; gateId: string; eventId: string; revoked: boolean } | null>;
  revoke(deviceId: string): Promise<void>;
}

export interface ScanRepository {
  /**
   * Must be idempotent on scanId: INSERT ... ON CONFLICT (scan_id) DO NOTHING, then return the stored outcome.
   * Duplicate detection locks the ticket row (SELECT ... FOR UPDATE) so concurrent gates serialise.
   */
  record(scan: Scan, ctx: { deviceId: string | null; gateId: string; eventId: string; receivedAt: Date }): Promise<Outcome>;
  headcount(eventId: string): Promise<{ gateId: string; inside: number }[]>;
}
