import { z } from 'zod';
import { ROLES, USER_STATUSES } from '../../shared/types';
import { IdSchema, IsoDateTime, PasswordSchema, UserIdSchema } from '../../shared/validation';

const RoleEnum = z.enum(ROLES);

export const UserSummary = z.object({
  id: UserIdSchema,
  email: z.email(),
  displayName: z.string(),
  roles: z.array(RoleEnum),
  emailVerified: z.boolean(),
  status: z.enum(USER_STATUSES),
});

export const RegisterBody = z.object({
  email: z.email(),
  password: PasswordSchema,
  displayName: z.string().trim().min(1).max(100),
  // Admin is never self-assignable; elevated roles other than student need admin approval.
  requestedRole: z.enum(['student', 'organizer', 'volunteer', 'faculty']).default('student'),
});
export const VerifyEmailBody = z.object({ token: z.string().min(16).max(512) });
export const EmailBody = z.object({ email: z.email() });
export const LoginBody = z.object({ email: z.email(), password: z.string().min(1).max(128) });
export const RefreshBody = z.object({ refreshToken: z.string().min(16).max(2048) });
export const PasswordResetConfirmBody = z.object({ token: z.string().min(16).max(512), newPassword: PasswordSchema });

export const SessionTokens = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresAt: IsoDateTime,
  user: UserSummary,
});
export const SessionInfo = z.object({
  id: IdSchema, createdAt: IsoDateTime, lastSeenAt: IsoDateTime, userAgent: z.string().nullable(), current: z.boolean(),
});

export const UpdateProfileBody = z.object({
  displayName: z.string().trim().min(1).max(100).optional(),
  department: z.string().trim().max(100).optional(),
  yearOfStudy: z.number().int().min(1).max(8).optional(),
  enrollmentNo: z.string().trim().max(50).optional(),
});
export const ProfileSchema = UserSummary.extend({
  department: z.string().nullable(), yearOfStudy: z.number().int().nullable(), enrollmentNo: z.string().nullable(),
});
export const RoleParams = z.object({ userId: UserIdSchema, role: RoleEnum });
