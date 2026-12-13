// Closed vocabularies shared by API contracts, services, web and scanner.
// The SQL CHECK constraints in infrastructure/database/migrations must list the same values
// (tests/database/enums-in-sync.test.ts enforces this).

export const ROLES = ['student', 'organizer', 'volunteer', 'faculty', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const ANALYTICS_METRICS = [
  'registrations', 'tickets', 'attendance', 'no-shows', 'gates', 'scan-conflicts', 'engagement', 'assistant',
] as const;

export const USER_STATUSES = ['active', 'suspended', 'deleted'] as const;
export const ORGANIZER_VERIFICATION_STATUSES = ['unverified', 'pending', 'verified', 'rejected'] as const;
export const ORGANIZER_MEMBER_ROLES = ['owner', 'manager', 'member'] as const;
export const EVENT_STATUSES = ['draft', 'pending_approval', 'approved', 'rejected', 'published', 'cancelled', 'completed'] as const;
export const POSTER_CONTENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export const POSTER_KINDS = ['poster', 'banner'] as const;
export const EXTRACTION_STATUSES = ['uploaded', 'processing', 'needs_review', 'confirmed', 'failed'] as const;
export const EXTRACTION_FIELDS = [
  'title', 'date', 'start_time', 'end_time', 'venue', 'eligibility', 'schedule', 'registration_url', 'registration_deadline', 'contact',
] as const;
export const FIELD_REVIEW_STATUSES = ['pending', 'accepted', 'edited', 'rejected'] as const;
export const REGISTRATION_STATUSES = ['confirmed', 'waitlisted', 'cancelled'] as const;
export const TICKET_STATUSES = ['valid', 'revoked'] as const;
export const GATE_STATUSES = ['open', 'closed'] as const;
export const DEVICE_STATUSES = ['active', 'revoked'] as const;
export const SCAN_DIRECTIONS = ['entry', 'exit'] as const;
export const SCAN_METHODS = ['qr_online', 'qr_offline', 'manual'] as const;
export const SCAN_RESULTS = [
  'accepted', 'duplicate', 'wrong_gate', 'expired', 'revoked', 'invalid_signature', 'unknown_ticket', 'wrong_event', 'gate_full', 'not_admitted',
] as const;
export const CONFLICT_KINDS = ['duplicate_entry', 'wrong_gate', 'revoked_ticket', 'expired_ticket', 'offline_double_entry', 'headcount_mismatch'] as const;
export const CONFLICT_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export const NOTIFICATION_CHANNELS = ['email', 'in_app'] as const;
export const NOTIFICATION_CATEGORIES = [
  'registration', 'event_update', 'announcement', 'organizer_followed', 'chat_mention', 'moderation',
] as const;
export const CHAT_MESSAGE_STATUSES = ['visible', 'hidden', 'deleted'] as const;
export const POLL_STATUSES = ['draft', 'open', 'closed'] as const;
export const FAQ_STATUSES = ['draft', 'approved', 'archived'] as const;
export const KNOWLEDGE_SOURCE_KINDS = ['event_details', 'announcement', 'faq'] as const;
export const KNOWLEDGE_VERSION_STATUSES = ['building', 'active', 'superseded'] as const;
export const UNANSWERED_STATUSES = ['open', 'answered', 'dismissed'] as const;
export const REPORT_TARGET_TYPES = ['chat_message', 'event', 'organizer', 'user', 'event_question'] as const;
export const REPORT_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export const AUDIT_CATEGORIES = ['auth', 'admin', 'scan', 'system'] as const;
export const EXPORT_TYPES = ['attendance', 'registrations', 'scan_conflicts', 'engagement', 'assistant'] as const;
export const EXPORT_STATUSES = ['queued', 'running', 'ready', 'failed'] as const;

/** Authenticated caller. Users act through roles; scanner devices act through a gate-scoped credential. */
export type Principal =
  | { kind: 'user'; userId: string; roles: readonly Role[]; sessionId?: string }
  | { kind: 'device'; deviceId: string; eventId: string; gateId: string };
