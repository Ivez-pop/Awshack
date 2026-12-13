import { defineModule } from '../../shared';
import { OkMessage } from '../../shared/validation';
import * as v from './schemas';

const org = { roles: ['organizer', 'admin'] } as const;
const ops = { roles: ['organizer', 'volunteer', 'faculty', 'admin'] } as const;
const ownEvent = { resource: 'event', param: 'eventId' } as const;
const ownGate = { resource: 'gate', param: 'gateId' } as const;
const opsGate = { resource: 'gate_ops', param: 'gateId' } as const;
const opsEvent = { resource: 'event_ops', param: 'eventId' } as const;

export const gatesModule = defineModule({
  number: 6,
  id: 'gates',
  name: 'Smart Gate Management & Attendance',
  routes: [
    { name: 'create', method: 'POST', path: '/v1/events/{eventId}/gates', summary: 'Create a gate', auth: org, ownership: ownEvent, body: v.CreateGateBody, response: { schema: v.GateSchema } },
    { name: 'list', method: 'GET', path: '/v1/events/{eventId}/gates', summary: 'List gates', auth: ops, ownership: ownEvent, response: { schema: v.GateSchema, list: true } },
    { name: 'update', method: 'PATCH', path: '/v1/gates/{gateId}', summary: 'Update gate capacity/status', auth: org, ownership: ownGate, body: v.UpdateGateBody, response: { status: 200, schema: v.GateSchema } },
    { name: 'setTicketTypes', method: 'PUT', path: '/v1/gates/{gateId}/ticket-types', summary: 'Allocate ticket types to a gate', auth: org, ownership: ownGate, body: v.GateTicketTypesBody, response: { status: 200, schema: v.GateSchema } },
    { name: 'assignVolunteer', method: 'PUT', path: '/v1/gates/{gateId}/volunteers/{userId}', summary: 'Assign a volunteer to a gate', auth: org, ownership: ownGate, response: { status: 200, schema: v.GateSchema } },
    { name: 'unassignVolunteer', method: 'DELETE', path: '/v1/gates/{gateId}/volunteers/{userId}', summary: 'Remove a volunteer from a gate', auth: org, ownership: ownGate, response: { status: 200, schema: v.GateSchema } },
    { name: 'createEnrollmentCode', method: 'POST', path: '/v1/gates/{gateId}/device-enrollment-codes', summary: 'One-time, short-lived code to enrol a scanner device', auth: { roles: ['organizer', 'volunteer', 'admin'] }, ownership: ownGate, response: { schema: v.EnrollmentCodeSchema } },
    { name: 'enrollDevice', method: 'POST', path: '/v1/scanner-devices/enroll', summary: 'Exchange an enrollment code for a device credential', auth: 'public', body: v.EnrollDeviceBody, response: { schema: v.DeviceCredentialSchema }, rateLimit: { max: 10, windowSeconds: 60 } },
    { name: 'revokeDevice', method: 'DELETE', path: '/v1/scanner-devices/{deviceId}', summary: 'Revoke a scanner device', auth: org, ownership: { resource: 'device', param: 'deviceId' }, response: { status: 200, schema: OkMessage } },
    { name: 'getDeviceConfig', method: 'GET', path: '/v1/scanner-devices/me/config', summary: 'Gate assignment and sync settings for the calling device', auth: 'device', response: { schema: v.DeviceConfigSchema } },
    { name: 'submitScan', method: 'POST', path: '/v1/scans', summary: 'Submit one scan (idempotent on scanId)', auth: 'device', body: v.ScanSubmission, response: { status: 200, schema: v.ScanOutcome } },
    { name: 'syncScans', method: 'POST', path: '/v1/scans/sync', summary: 'Upload scans recorded offline; per-scan outcomes returned', auth: 'device', body: v.SyncScansBody, response: { status: 200, schema: v.SyncScansResult } },
    { name: 'manualAttendance', method: 'POST', path: '/v1/gates/{gateId}/manual-attendance', summary: 'Manual fallback when a QR cannot be scanned (reason required, audited)', auth: { roles: ['volunteer', 'organizer'] }, ownership: opsGate, body: v.ManualAttendanceBody, response: { schema: v.ScanOutcome } },
    { name: 'headcount', method: 'GET', path: '/v1/events/{eventId}/headcount', summary: 'Live headcount (assigned volunteers see only their own gates)', auth: ops, ownership: opsEvent, response: { schema: v.HeadcountSchema } },
    { name: 'listConflicts', method: 'GET', path: '/v1/events/{eventId}/scan-conflicts', summary: 'Scan conflicts', auth: ops, ownership: ownEvent, response: { schema: v.ScanConflictSchema, list: true } },
    { name: 'resolveConflict', method: 'POST', path: '/v1/scan-conflicts/{conflictId}/resolution', summary: 'Resolve or dismiss a conflict', auth: org, ownership: { resource: 'conflict', param: 'conflictId' }, body: v.ResolveConflictBody, response: { status: 200, schema: v.ScanConflictSchema } },
    { name: 'scanAuditLog', method: 'GET', path: '/v1/events/{eventId}/scan-audit-log', summary: 'Immutable scan log', auth: org, ownership: ownEvent, response: { schema: v.ScanAuditSchema, list: true } },
    { name: 'exportAttendance', method: 'GET', path: '/v1/events/{eventId}/attendance.csv', summary: 'Attendance CSV for faculty', auth: { roles: ['faculty', 'organizer', 'admin'] }, ownership: ownEvent, response: { schema: undefined, contentType: 'text/csv' } },
    { name: 'issueCertificates', method: 'POST', path: '/v1/events/{eventId}/certificates', summary: 'Generate attendance certificates', auth: org, ownership: ownEvent, body: v.IssueCertificatesBody, response: { status: 202, schema: OkMessage } },
    { name: 'verifyCertificate', method: 'GET', path: '/v1/certificates/verify/{code}', summary: 'Public certificate check: event, holder name and issue date only', auth: 'public', response: { schema: v.CertificateVerificationSchema }, rateLimit: { max: 30, windowSeconds: 60 } },
    { name: 'listMyCertificates', method: 'GET', path: '/v1/certificates/mine', summary: 'My certificates', auth: 'authenticated', response: { schema: v.CertificateSchema, list: true } },
  ],
});
