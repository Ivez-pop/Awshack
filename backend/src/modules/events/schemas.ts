import { z } from 'zod';
import { EVENT_STATUSES, POSTER_CONTENT_TYPES, POSTER_KINDS } from '../../shared/types';
import { IdSchema, IsoDateTime, PaginationQuery, UserIdSchema } from '../../shared/validation';

export const EligibilitySchema = z.object({
  departments: z.array(z.string()).optional(),
  yearsOfStudy: z.array(z.number().int().min(1).max(8)).optional(),
  notes: z.string().max(500).optional(),
});
export const TicketTypeInput = z.object({
  id: IdSchema.optional(),
  name: z.string().trim().min(1).max(60),
  capacity: z.number().int().min(0),
  priceMinor: z.number().int().min(0).default(0),
  eligibility: EligibilitySchema.optional(),
});
export const ScheduleItemInput = z.object({
  title: z.string().trim().min(1).max(200),
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  venue: z.string().max(200).optional(),
}).refine((s) => Date.parse(s.endsAt) > Date.parse(s.startsAt), { message: 'endsAt must be after startsAt', path: ['endsAt'] });

export const EventSchema = z.object({
  id: IdSchema,
  organizerId: UserIdSchema,
  title: z.string(),
  description: z.string(),
  category: z.string(),
  status: z.enum(EVENT_STATUSES),
  venueName: z.string().nullable(),
  startsAt: IsoDateTime.nullable(),
  endsAt: IsoDateTime.nullable(),
  capacity: z.number().int().nullable(),
  registrationOpensAt: IsoDateTime.nullable(),
  registrationClosesAt: IsoDateTime.nullable(),
  posterUrl: z.url().nullable(),
  bannerUrl: z.url().nullable(),
  version: z.number().int(),
});

/** events.get: the event plus what a participant needs before registering. */
export const EventDetailSchema = EventSchema.extend({
  venueAddress: z.string().nullable(),
  eligibility: EligibilitySchema.nullable(),
  /** Present for the event's managers only. */
  facultyIds: z.array(UserIdSchema).optional(),
  schedule: z.array(z.object({ title: z.string(), startsAt: IsoDateTime, endsAt: IsoDateTime, venue: z.string().optional() })),
  ticketTypes: z.array(z.object({ id: IdSchema, name: z.string(), capacity: z.number().int(), priceMinor: z.number().int(), eligibility: EligibilitySchema.nullable() })),
});

export const CreateEventBody = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(10_000).default(''),
  category: z.string().trim().min(1).max(60),
  venueName: z.string().trim().max(200).optional(),
  venueAddress: z.string().trim().max(500).optional(),
  capacity: z.number().int().min(1).optional(),
  registrationOpensAt: IsoDateTime.optional(),
  registrationClosesAt: IsoDateTime.optional(),
  eligibility: EligibilitySchema.optional(),
  /** Shown on the organizer's public page; the organizer must be one the caller owns (defaults to their only one). */
  organizerId: IdSchema.optional(),
  startsAt: IsoDateTime.optional(),
  endsAt: IsoDateTime.optional(),
}).refine(
  (e) => !e.registrationOpensAt || !e.registrationClosesAt || Date.parse(e.registrationClosesAt) > Date.parse(e.registrationOpensAt),
  { message: 'registrationClosesAt must be after registrationOpensAt', path: ['registrationClosesAt'] },
).refine(
  (e) => !e.startsAt || !e.endsAt || Date.parse(e.endsAt) > Date.parse(e.startsAt),
  { message: 'endsAt must be after startsAt', path: ['endsAt'] },
);
export const UpdateEventBody = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(10_000),
  category: z.string().trim().min(1).max(60),
  venueName: z.string().trim().max(200),
  venueAddress: z.string().trim().max(500),
  capacity: z.number().int().min(1),
  registrationOpensAt: IsoDateTime,
  registrationClosesAt: IsoDateTime,
  eligibility: EligibilitySchema,
  /** Faculty who may read this event's attendance reports (Cognito subs). */
  facultyIds: z.array(UserIdSchema).max(20),
  expectedVersion: z.number().int(), // optimistic concurrency
}).partial().required({ expectedVersion: true });

export const ListEventsQuery = PaginationQuery.extend({
  q: z.string().max(100).optional(),
  category: z.string().max(60).optional(),
  organizerId: UserIdSchema.optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  registrationOpen: z.coerce.boolean().optional(),
});
export const CancelEventBody = z.object({ reason: z.string().trim().min(3).max(1000) });
export const ScheduleBody = z.object({ items: z.array(ScheduleItemInput).max(100) });
export const TicketTypesBody = z.object({ ticketTypes: z.array(TicketTypeInput).min(1).max(20) });
export const AssetUploadBody = z.object({
  kind: z.enum(POSTER_KINDS),
  contentType: z.enum(POSTER_CONTENT_TYPES),
  sizeBytes: z.number().int().positive().max(10_000_000),
});
/** Provide the CSV inline (`csv`, header `email,name`, max 200 rows) or reference an uploaded file (`uploadId`, not supported by every deployment). */
export const ParticipantImportBody = z.object({
  uploadId: IdSchema.optional(),
  csv: z.string().max(200_000).optional(),
  dryRun: z.boolean().default(true),
}).refine((b) => !!b.uploadId !== !!b.csv, { message: 'Provide exactly one of uploadId or csv', path: ['csv'] });
export const ParticipantImportReport = z.object({
  accepted: z.number().int(), rejected: z.number().int(),
  ticketsIssued: z.number().int().optional(), emailsSent: z.number().int().optional(), emailsFailed: z.number().int().optional(),
  errors: z.array(z.object({ row: z.number().int(), message: z.string() })),
});
export const ParticipantSchema = z.object({ userId: IdSchema, email: z.email(), displayName: z.string(), status: z.string() });
