import { z } from 'zod';
import { ProfileSchema, UpdateProfileBody, UserSummary } from '@contracts/modules/auth/schemas';
import type { ApiClient } from './client';

/** Campus profile (used for event eligibility) and admin role management. */
export const usersApi = (api: ApiClient) => ({
  me: (signal?: AbortSignal) => api.request('GET', '/v1/users/me', { schema: ProfileSchema, signal }),
  updateMe: (body: z.input<typeof UpdateProfileBody>) => api.request('PATCH', '/v1/users/me', { body, schema: ProfileSchema }),
  roles: (userId: string) => api.request('GET', `/v1/users/${encodeURIComponent(userId)}/roles`, { schema: z.array(z.string()) }),
  grantRole: (userId: string, role: string) => api.request('PUT', `/v1/users/${encodeURIComponent(userId)}/roles/${role}`, { schema: UserSummary }),
  revokeRole: (userId: string, role: string) => api.request('DELETE', `/v1/users/${encodeURIComponent(userId)}/roles/${role}`, { schema: UserSummary }),
});
