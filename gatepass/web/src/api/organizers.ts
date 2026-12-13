import { z } from 'zod';
import { CreateOrganizerBody, FollowerSchema, FollowerStats, FollowingSchema, FollowPreferencesBody, LogoUploadBody, OrganizerEventsSchema, OrganizerSchema, UpdateOrganizerBody, VerificationRequestBody } from '@contracts/modules/organizers/schemas';
import { DecisionBody, PendingItem } from '@contracts/modules/administration/schemas';
import { OkMessage, SignedUploadUrl } from '@contracts/shared/validation';
import type { ApiClient } from './client';

/** Every call the organizer-profile and following screens make; response shapes follow docs/api/openapi/02-organizers.json. */
export const organizersApi = (api: ApiClient) => ({
  list: (q?: string, signal?: AbortSignal) => api.request('GET', '/v1/organizers', { query: { q: q || undefined, limit: 100 }, schema: z.array(OrganizerSchema), signal }),
  get: (id: string, signal?: AbortSignal) => api.request('GET', `/v1/organizers/${id}`, { schema: OrganizerSchema, signal }),
  events: (id: string, signal?: AbortSignal) => api.request('GET', `/v1/organizers/${id}/events`, { schema: OrganizerEventsSchema, signal }),
  mine: (signal?: AbortSignal) => api.request('GET', '/v1/users/me/organizers', { schema: z.array(OrganizerSchema), signal }),
  create: (body: z.input<typeof CreateOrganizerBody>) => api.request('POST', '/v1/organizers', { body, schema: OrganizerSchema }),
  update: (id: string, body: z.input<typeof UpdateOrganizerBody>) => api.request('PATCH', `/v1/organizers/${id}`, { body, schema: OrganizerSchema }),
  requestVerification: (id: string, body: z.input<typeof VerificationRequestBody> = {}) => api.request('POST', `/v1/organizers/${id}/verification-requests`, { body, schema: OkMessage }),
  followers: (id: string, signal?: AbortSignal) => api.request('GET', `/v1/organizers/${id}/followers`, { schema: z.array(FollowerSchema), signal }),
  followerStats: (id: string, signal?: AbortSignal) => api.request('GET', `/v1/organizers/${id}/follower-stats`, { schema: FollowerStats, signal }),
  follow: (id: string) => api.request('PUT', `/v1/organizers/${id}/follow`, { schema: FollowingSchema }),
  unfollow: (id: string) => api.request('DELETE', `/v1/organizers/${id}/follow`, { schema: OkMessage }),
  setPreferences: (id: string, body: z.input<typeof FollowPreferencesBody>) => api.request('PATCH', `/v1/organizers/${id}/follow`, { body, schema: FollowingSchema }),
  following: (signal?: AbortSignal) => api.request('GET', '/v1/users/me/following', { schema: z.array(FollowingSchema), signal }),
  pendingVerifications: (signal?: AbortSignal) => api.request('GET', '/v1/admin/organizer-verifications', { schema: z.array(PendingItem), signal }),
  decideVerification: (id: string, body: z.input<typeof DecisionBody>) => api.request('POST', `/v1/admin/organizer-verifications/${id}/decision`, { body, schema: OkMessage }),

  /** Checks type and size locally (same schema as the server), uploads straight to S3, then attaches the logo to the profile. */
  async uploadLogo(id: string, file: Pick<File, 'type' | 'size'> & Blob, doFetch: typeof fetch = fetch) {
    const want = LogoUploadBody.parse({ contentType: file.type, sizeBytes: file.size });
    const target = await api.request('POST', `/v1/organizers/${id}/logo-upload-url`, { body: want, schema: SignedUploadUrl });
    const put = await doFetch(target.url, { method: target.method, headers: target.headers, body: file });
    if (!put.ok) throw new Error(`Logo upload failed (${put.status}).`);
    return api.request('PATCH', `/v1/organizers/${id}`, { body: { logoUploadId: target.uploadId }, schema: OrganizerSchema });
  },
});
