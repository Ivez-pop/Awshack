import { z } from 'zod';
import { CreateEventBody, EventSchema, ParticipantImportReport, ParticipantSchema } from '@contracts/modules/events/schemas';
import { CreateGateBody, EnrollmentCodeSchema, GateSchema, HeadcountSchema } from '@contracts/modules/gates/schemas';
import type { ApiClient } from './client';

/**
 * Every call the organiser UI makes. Response shapes follow docs/api/openapi: one resource is `data: {…}`,
 * a list is `data: […]` plus `page` (the client returns `data`, so lists parse as arrays).
 */
export const gateFlowApi = (api: ApiClient) => ({
  createEvent: (body: z.input<typeof CreateEventBody>) => api.request('POST', '/v1/events', { body, schema: EventSchema }),
  createGate: (eventId: string, body: z.input<typeof CreateGateBody>) => api.request('POST', `/v1/events/${eventId}/gates`, { body, schema: GateSchema }),
  listGates: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/gates`, { schema: z.array(GateSchema), signal }),
  importParticipants: (eventId: string, csv: string, dryRun: boolean) =>
    api.request('POST', `/v1/events/${eventId}/participants/import`, { body: { csv, dryRun }, schema: ParticipantImportReport }),
  listParticipants: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/participants`, { schema: z.array(ParticipantSchema), signal }),
  headcount: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}/headcount`, { schema: HeadcountSchema, signal }),
  createEnrollmentCode: (gateId: string) => api.request('POST', `/v1/gates/${gateId}/device-enrollment-codes`, { schema: EnrollmentCodeSchema }),
});
