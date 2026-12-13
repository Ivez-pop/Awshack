import { z } from 'zod';
import { CancelEventBody, EventDetailSchema, EventSchema, ScheduleBody, TicketTypesBody, UpdateEventBody } from '@contracts/modules/events/schemas';
import type { AssetUploadBody } from '@contracts/modules/events/schemas';
import { OkMessage, SignedUploadUrl } from '@contracts/shared/validation';
import type { ApiClient } from './client';

/** Event discovery (public) and the organiser's event management calls. */
export const eventsApi = (api: ApiClient) => ({
  list: (query: { q?: string; category?: string; organizerId?: string; registrationOpen?: boolean; limit?: number; cursor?: string }, signal?: AbortSignal) => api.request('GET', '/v1/events', { query, schema: z.array(EventSchema), signal }),
  listManaged: (signal?: AbortSignal) => api.request('GET', '/v1/events/managed', { schema: z.array(EventSchema), signal }),
  get: (eventId: string, signal?: AbortSignal) => api.request('GET', `/v1/events/${eventId}`, { schema: EventDetailSchema, signal }),
  update: (eventId: string, body: z.input<typeof UpdateEventBody>) => api.request('PATCH', `/v1/events/${eventId}`, { body, schema: EventSchema }),
  submit: (eventId: string) => api.request('POST', `/v1/events/${eventId}/submit`, { schema: EventSchema }),
  publish: (eventId: string) => api.request('POST', `/v1/events/${eventId}/publish`, { schema: EventSchema }),
  cancel: (eventId: string, body: z.input<typeof CancelEventBody>) => api.request('POST', `/v1/events/${eventId}/cancel`, { body, schema: EventSchema }),
  putSchedule: (eventId: string, body: z.input<typeof ScheduleBody>) => api.request('PUT', `/v1/events/${eventId}/schedule`, { body, schema: OkMessage }),
  putTicketTypes: (eventId: string, body: z.input<typeof TicketTypesBody>) => api.request('PUT', `/v1/events/${eventId}/ticket-types`, { body, schema: OkMessage }),
  /** Gets a presigned URL, then sends the file straight to S3 (the API never sees the bytes). */
  async uploadAsset(eventId: string, kind: z.input<typeof AssetUploadBody>['kind'], file: File) {
    const u = await api.request('POST', `/v1/events/${eventId}/assets/upload-url`, { body: { kind, contentType: file.type, sizeBytes: file.size }, schema: SignedUploadUrl });
    const r = await fetch(u.url, { method: 'PUT', headers: u.headers, body: file }).catch(() => null);
    if (!r?.ok) throw new Error('The upload to storage failed. Try again.');
  },
});
