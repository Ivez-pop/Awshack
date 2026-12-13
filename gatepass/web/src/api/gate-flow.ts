import { z } from 'zod';
import { CreateEventBody, EventSchema, ParticipantImportReport, ParticipantSchema } from '@contracts/modules/events/schemas';
import { CertificateSchema, CertificateVerificationSchema, CreateGateBody, EnrollmentCodeSchema, GateSchema, HeadcountSchema, ManualAttendanceBody, ResolveConflictBody, ScanAuditSchema, ScanConflictSchema, ScanOutcome, UpdateGateBody } from '@contracts/modules/gates/schemas';
import { RevokeTicketBody } from '@contracts/modules/ticketing/schemas';
import { OkMessage } from '@contracts/shared/validation';
import type { ApiClient } from './client';

/**
 * Every call the organiser UI makes. Response shapes follow docs/api/openapi: one resource is `data: {…}`,
 * a list is `data: […]` plus `page` (the client returns `data`, so lists parse as arrays).
 */
export const gateFlowApi = (api: ApiClient) => ({
  createEvent: (body: z.input<typeof CreateEventBody>) => api.request('POST', '/v1/events', { body, schema: EventSchema }),
  createGate: (eventId: string, body: z.input<typeof CreateGateBody>) => api.request('POST', `/v1/events/${eventId}/gates`, { body, schema: GateSchema }),
  updateGate: (gateId: string, body: z.input<typeof UpdateGateBody>) => api.request('PATCH', `/v1/gates/${gateId}`, { body, schema: GateSchema }),
  setGateTicketTypes: (gateId: string, ticketTypeIds: string[]) => api.request('PUT', `/v1/gates/${gateId}/ticket-types`, { body: { ticketTypeIds }, schema: GateSchema }),
  assignVolunteer: (gateId: string, userId: string) => api.request('PUT', `/v1/gates/${gateId}/volunteers/${userId}`, { schema: GateSchema }),
  unassignVolunteer: (gateId: string, userId: string) => api.request('DELETE', `/v1/gates/${gateId}/volunteers/${userId}`, { schema: GateSchema }),
  issueCertificates: (eventId: string, minimumAttendanceMinutes: number) => api.request('POST', `/v1/events/${eventId}/certificates`, { body: { minimumAttendanceMinutes }, schema: OkMessage }),
  listMyCertificates: (signal?: AbortSignal) => api.request('GET', '/v1/certificates/mine', { schema: z.array(CertificateSchema), signal }),
  verifyCertificate: (code: string, signal?: AbortSignal) => api.request('GET', `/v1/certificates/verify/${encodeURIComponent(code)}`, { schema: CertificateVerificationSchema, signal }),
  listGates: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/gates`, { schema: z.array(GateSchema), signal }),
  importParticipants: (eventId: string, csv: string, dryRun: boolean) =>
    api.request('POST', `/v1/events/${eventId}/participants/import`, { body: { csv, dryRun }, schema: ParticipantImportReport }),
  listParticipants: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/participants`, { schema: z.array(ParticipantSchema), signal }),
  headcount: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/headcount`, { schema: HeadcountSchema, signal }),
  attendanceCsv: (eventId: string, signal?: AbortSignal) => api.requestText(`/v1/events/${eventId}/attendance.csv`, signal),
  manualAttendance: (gateId: string, body: z.input<typeof ManualAttendanceBody>) => api.request('POST', `/v1/gates/${gateId}/manual-attendance`, { body, schema: ScanOutcome }),
  listConflicts: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/scan-conflicts`, { schema: z.array(ScanConflictSchema), signal }),
  resolveConflict: (conflictId: string, body: z.input<typeof ResolveConflictBody>) => api.request('POST', `/v1/scan-conflicts/${conflictId}/resolution`, { body, schema: ScanConflictSchema }),
  scanAuditLog: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/scan-audit-log`, { schema: z.array(ScanAuditSchema), signal }),
  revokeTicket: (ticketId: string, body: z.input<typeof RevokeTicketBody>) => api.request('POST', `/v1/tickets/${ticketId}/revoke`, { body, schema: OkMessage }),
  revokeDevice: (deviceId: string) => api.request('DELETE', `/v1/scanner-devices/${deviceId}`, { schema: OkMessage }),
  createEnrollmentCode: (gateId: string) => api.request('POST', `/v1/gates/${gateId}/device-enrollment-codes`, { schema: EnrollmentCodeSchema }),
});
