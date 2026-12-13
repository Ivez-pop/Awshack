import { defineModule } from '@cep/shared';
import { OkMessage, SignedUploadUrl } from '@cep/validation';
import { organizers as v } from '@cep/validation';

const owner = { roles: ['organizer', 'admin'] } as const;
const own = { resource: 'organizer', param: 'organizerId' } as const;

export const organizersModule = defineModule({
  number: 2,
  id: 'organizers',
  name: 'Organizer Profiles & Social Networking',
  routes: [
    { name: 'create', method: 'POST', path: '/v1/organizers', summary: 'Create an organizer (society) profile', auth: { roles: ['organizer'] }, body: v.CreateOrganizerBody, response: { schema: v.OrganizerSchema } },
    { name: 'list', method: 'GET', path: '/v1/organizers', summary: 'List organizers', auth: 'public', query: v.ListOrganizersQuery, response: { schema: v.OrganizerSchema, list: true } },
    { name: 'get', method: 'GET', path: '/v1/organizers/{organizerId}', summary: 'Get an organizer profile', auth: 'public', response: { schema: v.OrganizerSchema } },
    { name: 'update', method: 'PATCH', path: '/v1/organizers/{organizerId}', summary: 'Update organizer profile', auth: owner, ownership: own, body: v.UpdateOrganizerBody, response: { status: 200, schema: v.OrganizerSchema } },
    { name: 'createLogoUploadUrl', method: 'POST', path: '/v1/organizers/{organizerId}/logo-upload-url', summary: 'Get a signed URL for a logo upload', auth: owner, ownership: own, body: v.LogoUploadBody, response: { schema: SignedUploadUrl } },
    { name: 'requestVerification', method: 'POST', path: '/v1/organizers/{organizerId}/verification-requests', summary: 'Ask admins to verify this organizer', auth: owner, ownership: own, body: v.VerificationRequestBody, response: { status: 202, schema: OkMessage } },
    { name: 'follow', method: 'PUT', path: '/v1/organizers/{organizerId}/follow', summary: 'Follow (idempotent; never creates duplicates)', auth: 'authenticated', response: { status: 200, schema: v.FollowingSchema } },
    { name: 'unfollow', method: 'DELETE', path: '/v1/organizers/{organizerId}/follow', summary: 'Unfollow (idempotent)', auth: 'authenticated', response: { status: 200, schema: OkMessage } },
    { name: 'updateFollowPreferences', method: 'PATCH', path: '/v1/organizers/{organizerId}/follow', summary: 'Choose which notifications this follow produces', auth: 'authenticated', body: v.FollowPreferencesBody, response: { status: 200, schema: v.FollowingSchema } },
    { name: 'listFollowers', method: 'GET', path: '/v1/organizers/{organizerId}/followers', summary: 'List followers', auth: owner, ownership: own, response: { schema: v.FollowerSchema, list: true } },
    { name: 'followerStats', method: 'GET', path: '/v1/organizers/{organizerId}/follower-stats', summary: 'Follower statistics', auth: owner, ownership: own, response: { schema: v.FollowerStats } },
    { name: 'listMyFollowing', method: 'GET', path: '/v1/users/me/following', summary: 'Organizers I follow', auth: 'authenticated', response: { schema: v.FollowingSchema, list: true } },
  ],
});
