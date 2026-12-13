import { z } from 'zod';
import { CONFLICT_KINDS, CONFLICT_STATUSES, GATE_STATUSES, SCAN_DIRECTIONS, SCAN_METHODS, SCAN_RESULTS } from '../../shared/types';
import { ticketTypeIdOf } from '../ticketing/schemas';
import { IdSchema, IsoDateTime, UserIdSchema } from '../../shared/validation';

/** A gate with no allocation admits every ticket type. `tt` is the ticket type from a verified QR token. Shared by the server and the offline scanner. */
export const gateAllowsTicketType = (allowed: readonly string[] | undefined, tt: string) => !allowed?.length || allowed.includes(ticketTypeIdOf(tt));

export const GateSchema = z.object({
  id: IdSchema, eventId: IdSchema, name: z.string(), capacity: z.number().int().nullable(),
  status: z.enum(GATE_STATUSES), ticketTypeIds: z.array(IdSchema), volunteerIds: z.array(UserIdSchema),
  /** Enrolled scanner phones; listed by gates.list only. */
  devices: z.array(z.object({ id: IdSchema, name: z.string(), status: z.enum(['active', 'revoked']) })).optional(),
});
export const CreateGateBody = z.object({ name: z.string().trim().min(1).max(60), capacity: z.number().int().min(1).optional() });
export const UpdateGateBody = CreateGateBody.partial().extend({ status: z.enum(GATE_STATUSES).optional() });
export const GateTicketTypesBody = z.object({ ticketTypeIds: z.array(IdSchema) });
export const EnrollmentCodeSchema = z.object({ code: z.string(), expiresAt: IsoDateTime });
export const EnrollDeviceBody = z.object({
  code: z.string().min(8).max(64),
  deviceName: z.string().trim().min(1).max(60),
  devicePublicKey: z.string().min(40).max(2048), // device-held key used to sign sync batches
});
export const DeviceCredentialSchema = z.object({ deviceId: IdSchema, deviceToken: z.string(), gateId: IdSchema, eventId: IdSchema });

/** scanId is generated on the device. It is the idempotency key: resubmitting the same scanId never double-counts. */
export const ScanSubmission = z.object({
  scanId: IdSchema,
  qrToken: z.string().min(20).max(4096),
  direction: z.enum(SCAN_DIRECTIONS),
  method: z.enum(['qr_online', 'qr_offline']),
  scannedAt: IsoDateTime, // device clock; server also records receivedAt
  localResult: z.enum(SCAN_RESULTS).optional(), // what the device decided offline
});
export const ScanOutcome = z.object({
  scanId: IdSchema, result: z.enum(SCAN_RESULTS), duplicateOfScanId: IdSchema.optional(), conflictId: IdSchema.optional(),
});
export const SyncScansBody = z.object({ scans: z.array(ScanSubmission).min(1).max(500), deviceBatchSignature: z.string().optional() });
export const SyncScansResult = z.object({ outcomes: z.array(ScanOutcome) });
export const ManualAttendanceBody = z.object({
  registrationId: IdSchema, direction: z.enum(SCAN_DIRECTIONS), reason: z.string().trim().min(3).max(300),
});
export const HeadcountSchema = z.object({
  eventId: IdSchema, inside: z.number().int(), totalEntries: z.number().int(), totalExits: z.number().int(),
  byGate: z.array(z.object({ gateId: IdSchema, inside: z.number().int(), capacity: z.number().int().nullable() })),
  asOf: IsoDateTime,
});
export const ScanConflictSchema = z.object({
  id: IdSchema, eventId: IdSchema, ticketId: IdSchema.nullable(), kind: z.enum(CONFLICT_KINDS),
  status: z.enum(CONFLICT_STATUSES), scanIds: z.array(IdSchema), detectedAt: IsoDateTime,
  /** Set once an organiser has resolved or dismissed the conflict. */
  resolvedAt: IsoDateTime.optional(), resolvedBy: UserIdSchema.optional(), note: z.string().optional(),
});
export const ResolveConflictBody = z.object({ resolution: z.enum(['resolved', 'dismissed']), note: z.string().max(500).optional() });
export const ScanAuditSchema = z.object({
  scanId: IdSchema, ticketId: IdSchema.nullable(), gateId: IdSchema, deviceId: IdSchema.nullable(),
  direction: z.enum(SCAN_DIRECTIONS), method: z.enum(SCAN_METHODS), result: z.enum(SCAN_RESULTS),
  scannedAt: IsoDateTime, receivedAt: IsoDateTime,
  /** Manual entries only: why it was done and by whom. */
  reason: z.string().optional(), actorId: UserIdSchema.optional(),
});
export const CertificateSchema = z.object({
  id: IdSchema, eventId: IdSchema, userId: UserIdSchema, verificationCode: z.string(), issuedAt: IsoDateTime, downloadUrl: z.url().nullable(),
  eventTitle: z.string().optional(),
});
/** What anyone holding a verification code may see. Deliberately no email, user id or ticket id. */
export const CertificateVerificationSchema = z.object({ valid: z.literal(true), eventTitle: z.string(), holderName: z.string(), issuedAt: IsoDateTime });
export const IssueCertificatesBody = z.object({ minimumAttendanceMinutes: z.number().int().min(0).default(0) });
export const DeviceConfigSchema = z.object({ gate: GateSchema, serverTime: IsoDateTime, syncIntervalSeconds: z.number().int() });
