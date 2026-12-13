import { z } from 'zod';

export const IdSchema = z.uuid();
/** Cognito `sub` values are 8-4-4-4-12 hex but not RFC 4122 UUIDs (the variant nibble can be 0-7), so z.uuid() rejects them. */
export const UserIdSchema = z.guid();
export const IsoDateTime = z.iso.datetime({ offset: true });
export const IsoDate = z.iso.date();

/** Passwords are verified by the identity provider; the length bounds only reject obviously bad input. */
export const PasswordSchema = z.string().min(12).max(128);

/** Builds an email schema restricted to the configured college domains (config: COLLEGE_EMAIL_DOMAINS). */
export const collegeEmail = (domains: readonly string[]) =>
  z.email().refine((e) => domains.includes(e.split('@')[1]?.toLowerCase() ?? ''), {
    message: `Email must belong to one of: ${domains.join(', ')}`,
  });

export const PaginationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(512).optional(),
});

export const PageInfo = z.object({ nextCursor: z.string().nullable() });

export const ErrorCodes = [
  'VALIDATION_FAILED', 'UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND', 'CONFLICT', 'RATE_LIMITED',
  'NOT_IMPLEMENTED', 'INTERNAL', 'UNPROCESSABLE', 'CAPACITY_FULL',
] as const;
export type ErrorCode = (typeof ErrorCodes)[number];

export const ErrorBody = z.object({
  error: z.object({
    code: z.enum(ErrorCodes),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string(),
  }),
});

export const OkMessage = z.object({ ok: z.literal(true) });
export const SignedUploadUrl = z.object({
  uploadId: IdSchema,
  url: z.url(),
  method: z.literal('PUT'),
  headers: z.record(z.string(), z.string()),
  expiresAt: IsoDateTime,
});
