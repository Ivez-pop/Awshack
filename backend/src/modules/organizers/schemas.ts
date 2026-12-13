import { z } from 'zod';
import { ORGANIZER_VERIFICATION_STATUSES } from '../../shared/types';
import { IdSchema, IsoDateTime, PaginationQuery, UserIdSchema } from '../../shared/validation';

export const OrganizerSchema = z.object({
  id: IdSchema,
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  logoUrl: z.url().nullable(),
  verificationStatus: z.enum(ORGANIZER_VERIFICATION_STATUSES),
  followerCount: z.number().int().nonnegative(),
});
export const CreateOrganizerBody = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().regex(/^[a-z0-9-]{3,60}$/),
  description: z.string().trim().max(2000).default(''),
  societyInfo: z.object({ department: z.string().max(100).optional(), facultyAdvisor: z.string().max(100).optional() }).optional(),
});
/** Written out (not `.partial()`): partial() would re-apply the description default and blank it on a PATCH that omits it. */
export const UpdateOrganizerBody = z.object({
  name: CreateOrganizerBody.shape.name.optional(),
  description: z.string().trim().max(2000).optional(),
  societyInfo: CreateOrganizerBody.shape.societyInfo,
  /** Id returned by the logo-upload-url call; the server checks the object really arrived before using it. */
  logoUploadId: IdSchema.optional(),
});
// stringbool: z.coerce.boolean() would turn the string "false" into true.
export const ListOrganizersQuery = PaginationQuery.extend({ q: z.string().max(100).optional(), verifiedOnly: z.stringbool().optional() });
export const LOGO_MAX_BYTES = 2_000_000;
export const LogoUploadBody = z.object({ contentType: z.enum(['image/jpeg', 'image/png']), sizeBytes: z.number().int().positive().max(LOGO_MAX_BYTES) });
export const VerificationRequestBody = z.object({ evidenceUploadId: IdSchema.optional(), note: z.string().max(1000).optional() });
export const FollowPreferencesBody = z.object({ notifyEmail: z.boolean().optional(), notifyInApp: z.boolean().optional() });
export const FollowerSchema = z.object({ userId: UserIdSchema, displayName: z.string(), followedAt: IsoDateTime });
export const FollowingSchema = z.object({ organizer: OrganizerSchema, followedAt: IsoDateTime, notifyEmail: z.boolean(), notifyInApp: z.boolean() });
export const FollowerStats = z.object({
  total: z.number().int(), gainedLast30Days: z.number().int(), lostLast30Days: z.number().int(),
});
export const OrganizerEventSchema = z.object({
  id: IdSchema, title: z.string(), startsAt: IsoDateTime.nullable(), endsAt: IsoDateTime.nullable(), venueName: z.string().nullable(),
});
export const OrganizerEventsSchema = z.object({ upcoming: z.array(OrganizerEventSchema), past: z.array(OrganizerEventSchema) });
