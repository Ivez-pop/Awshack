import { z } from 'zod';
import { EXTRACTION_FIELDS, EXTRACTION_STATUSES, FIELD_REVIEW_STATUSES, POSTER_CONTENT_TYPES } from '../../shared/types';
import { IdSchema, IsoDateTime } from '../../shared/validation';

export const PosterUploadBody = z.object({
  filename: z.string().min(1).max(255),
  contentType: z.enum(POSTER_CONTENT_TYPES),
  sizeBytes: z.number().int().positive().max(10_000_000),
  eventId: IdSchema.optional(), // absent when creating a new event from a poster
});
export const StartExtractionBody = z.object({ uploadId: IdSchema, eventId: IdSchema.optional() });

export const ExtractedField = z.object({
  field: z.enum(EXTRACTION_FIELDS),
  value: z.unknown(),
  confidence: z.number().min(0).max(1),
  sourceText: z.string(), // exact OCR text span the value came from
  reviewStatus: z.enum(FIELD_REVIEW_STATUSES),
  confirmedValue: z.unknown().optional(),
});
export const ExtractionIssue = z.object({
  kind: z.enum(['missing', 'conflict']),
  field: z.enum(EXTRACTION_FIELDS),
  detail: z.string(),
});
export const ExtractionSchema = z.object({
  id: IdSchema,
  eventId: IdSchema.nullable(),
  status: z.enum(EXTRACTION_STATUSES),
  fields: z.array(ExtractedField),
  issues: z.array(ExtractionIssue),
  createdAt: IsoDateTime,
});
export const ReviewFieldsBody = z.object({
  fields: z.array(z.object({
    field: z.enum(EXTRACTION_FIELDS),
    action: z.enum(['accept', 'edit', 'reject']),
    value: z.unknown().optional(),
  }).refine((f) => f.action !== 'edit' || f.value !== undefined, { message: 'value required when action is edit' })).min(1),
});
export const ConfirmExtractionBody = z.object({ eventId: IdSchema.optional(), expectedEventVersion: z.number().int().optional() });
export const PosterVersionCompareQuery = z.object({ fromVersion: z.coerce.number().int().min(1), toVersion: z.coerce.number().int().min(1) });
export const PosterVersionDiff = z.object({
  changes: z.array(z.object({ field: z.enum(EXTRACTION_FIELDS), before: z.unknown(), after: z.unknown() })),
});
export const PosterVersionSchema = z.object({
  version: z.number().int(), posterUrl: z.url(), uploadedAt: IsoDateTime, extractionId: IdSchema.nullable(),
});
