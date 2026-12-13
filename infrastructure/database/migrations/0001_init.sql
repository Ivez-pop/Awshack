-- Initial schema for all 11 modules. PostgreSQL 15+. See docs/database/DATABASE_DESIGN.md.
-- Enumerations are CHECK constraints (cheap to evolve); the value sets mirror packages/types/src/index.ts.

CREATE EXTENSION IF NOT EXISTS citext;

-- ======================================================================
-- Module 01: users, roles, profiles, sessions
-- ======================================================================
CREATE TABLE users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email              citext NOT NULL UNIQUE,
  display_name       text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  external_subject   text UNIQUE,                         -- identity provider subject (Cognito sub)
  email_verified_at  timestamptz,
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  suspended_until    timestamptz,
  suspension_reason  text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_roles (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('student','organizer','volunteer','faculty','admin')),
  granted_by uuid REFERENCES users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE student_profiles (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enrollment_no text UNIQUE,
  department    text,
  year_of_study int CHECK (year_of_study BETWEEN 1 AND 8)
);

CREATE TABLE faculty_profiles (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  department text,
  employee_no text UNIQUE
);

CREATE TABLE user_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash bytea NOT NULL,                      -- hash only; the token is never stored
  user_agent         text,
  ip                 inet,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_seen_at       timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  revoked_at         timestamptz
);
CREATE INDEX user_sessions_active_idx ON user_sessions (user_id) WHERE revoked_at IS NULL;

-- ======================================================================
-- Module 02: organizers and followers
-- ======================================================================
CREATE TABLE organizers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  name                text NOT NULL,
  description         text NOT NULL DEFAULT '',
  society_info        jsonb NOT NULL DEFAULT '{}',
  logo_s3_key         text,
  verification_status text NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','pending','verified','rejected')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Membership is the basis of event ownership: a user manages an event iff they are a member of its organizer.
CREATE TABLE organizer_members (
  organizer_id uuid NOT NULL REFERENCES organizers(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  member_role  text NOT NULL CHECK (member_role IN ('owner','manager','member')),
  PRIMARY KEY (organizer_id, user_id)
);
CREATE INDEX organizer_members_user_idx ON organizer_members (user_id);

CREATE TABLE organizer_verifications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id       uuid NOT NULL REFERENCES organizers(id) ON DELETE CASCADE,
  requested_by       uuid NOT NULL REFERENCES users(id),
  evidence_s3_key    text,
  note               text,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
  reviewed_by        uuid REFERENCES users(id),
  reviewed_at        timestamptz,
  review_note        text,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX organizer_verifications_one_pending ON organizer_verifications (organizer_id) WHERE status = 'pending';

-- The composite primary key makes duplicate follows impossible.
CREATE TABLE organizer_followers (
  organizer_id  uuid NOT NULL REFERENCES organizers(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notify_email  boolean NOT NULL DEFAULT true,
  notify_in_app boolean NOT NULL DEFAULT true,
  followed_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organizer_id, user_id)
);
CREATE INDEX organizer_followers_user_idx ON organizer_followers (user_id, followed_at DESC);

-- ======================================================================
-- Module 03: events
-- ======================================================================
CREATE TABLE events (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id           uuid NOT NULL REFERENCES organizers(id),
  created_by             uuid NOT NULL REFERENCES users(id),
  title                  text NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  description            text NOT NULL DEFAULT '',
  category               text NOT NULL,
  status                 text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','approved','rejected','published','cancelled','completed')),
  venue_name             text,
  venue_address          text,
  starts_at              timestamptz,
  ends_at                timestamptz,
  capacity               int CHECK (capacity IS NULL OR capacity >= 0),   -- overall cap; NULL = sum of ticket types
  registered_count       int NOT NULL DEFAULT 0 CHECK (registered_count >= 0),
  eligibility            jsonb NOT NULL DEFAULT '{}',
  registration_opens_at  timestamptz,
  registration_closes_at timestamptz,
  version                int NOT NULL DEFAULT 1,                          -- optimistic concurrency + knowledge refresh trigger
  published_at           timestamptz,
  cancelled_at           timestamptz,
  cancel_reason          text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at),
  CHECK (registration_closes_at IS NULL OR registration_opens_at IS NULL OR registration_closes_at > registration_opens_at),
  CHECK (capacity IS NULL OR registered_count <= capacity)
);
CREATE INDEX events_discovery_idx ON events (starts_at) WHERE status = 'published';
CREATE INDEX events_organizer_idx ON events (organizer_id, status);
CREATE INDEX events_search_idx ON events USING gin (to_tsvector('simple', title || ' ' || description));

CREATE TABLE event_schedules (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id  uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  title     text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at   timestamptz NOT NULL,
  venue     text,
  CHECK (ends_at > starts_at)
);
CREATE INDEX event_schedules_event_idx ON event_schedules (event_id, starts_at);

-- Capacity lives here. registered_count is only changed by the conditional UPDATE in ticketing;
-- the CHECK is the last line of defence against over-booking.
CREATE TABLE ticket_types (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id         uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name             text NOT NULL,
  capacity         int NOT NULL CHECK (capacity >= 0),
  registered_count int NOT NULL DEFAULT 0 CHECK (registered_count >= 0),
  price_minor      int NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  eligibility      jsonb NOT NULL DEFAULT '{}',
  UNIQUE (event_id, name),
  UNIQUE (id, event_id),                                  -- target for composite FKs that must stay inside one event
  CHECK (registered_count <= capacity)
);

CREATE TABLE event_posters (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id     uuid REFERENCES events(id) ON DELETE CASCADE,   -- NULL until an event is created from the poster
  kind         text NOT NULL CHECK (kind IN ('poster','banner')),
  version      int NOT NULL DEFAULT 1 CHECK (version >= 1),
  s3_key       text NOT NULL UNIQUE,
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg','image/png','application/pdf')),
  size_bytes   int NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10000000),
  sha256       bytea,
  scan_status  text NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending','clean','rejected')),  -- malware/content scan
  uploaded_by  uuid NOT NULL REFERENCES users(id),
  uploaded_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX event_posters_version_uq ON event_posters (event_id, kind, version) WHERE event_id IS NOT NULL;

-- ======================================================================
-- Module 04: poster extraction (suggestions only; never authoritative until confirmed)
-- ======================================================================
CREATE TABLE poster_extractions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  poster_id     uuid NOT NULL REFERENCES event_posters(id) ON DELETE CASCADE,
  event_id      uuid REFERENCES events(id) ON DELETE SET NULL,
  status        text NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded','processing','needs_review','confirmed','failed')),
  ocr_text      text,
  ocr_provider  text,
  model_id      text,
  error         text,
  created_by    uuid NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  confirmed_at  timestamptz,
  confirmed_by  uuid REFERENCES users(id),
  CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL))
);

CREATE TABLE poster_extraction_fields (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  extraction_id   uuid NOT NULL REFERENCES poster_extractions(id) ON DELETE CASCADE,
  field_name      text NOT NULL CHECK (field_name IN ('title','date','start_time','end_time','venue','eligibility','schedule','registration_url','registration_deadline','contact')),
  value           jsonb NOT NULL,
  confidence      numeric(4,3) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  source_text     text NOT NULL,
  review_status   text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','accepted','edited','rejected')),
  confirmed_value jsonb,
  UNIQUE (extraction_id, field_name)
);

CREATE TABLE poster_extraction_issues (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  extraction_id uuid NOT NULL REFERENCES poster_extractions(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('missing','conflict')),
  field_name    text NOT NULL,
  detail        text NOT NULL
);

-- ======================================================================
-- Module 05: registrations, waitlist, tickets
-- ======================================================================
CREATE TABLE registrations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id        uuid NOT NULL REFERENCES events(id),
  ticket_type_id  uuid NOT NULL,
  user_id         uuid NOT NULL REFERENCES users(id),
  status          text NOT NULL CHECK (status IN ('confirmed','waitlisted','cancelled')),
  idempotency_key text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  cancelled_at    timestamptz,
  FOREIGN KEY (ticket_type_id, event_id) REFERENCES ticket_types (id, event_id),   -- ticket type must belong to the event
  UNIQUE (id, event_id)
);
-- One live registration per user per event; cancelled rows are kept for history.
CREATE UNIQUE INDEX registrations_one_live_per_user ON registrations (event_id, user_id) WHERE status <> 'cancelled';
CREATE UNIQUE INDEX registrations_idem_uq ON registrations (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX registrations_user_idx ON registrations (user_id, created_at DESC);
CREATE INDEX registrations_event_status_idx ON registrations (event_id, status);

CREATE TABLE waitlist_entries (
  registration_id uuid PRIMARY KEY REFERENCES registrations(id) ON DELETE CASCADE,
  seq             bigint GENERATED ALWAYS AS IDENTITY,    -- promotion order; gaps are fine
  promoted_at     timestamptz
);
CREATE INDEX waitlist_pending_idx ON waitlist_entries (seq) WHERE promoted_at IS NULL;

-- Public keys only. Private signing keys live in AWS KMS and are never stored here.
CREATE TABLE ticket_signing_keys (
  kid         text PRIMARY KEY,
  algorithm   text NOT NULL DEFAULT 'Ed25519' CHECK (algorithm = 'Ed25519'),
  public_key  bytea NOT NULL CHECK (length(public_key) = 32),
  kms_key_arn text NOT NULL,
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired','revoked')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  not_after   timestamptz
);

CREATE TABLE tickets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),   -- the unique ticket identifier embedded in the QR token
  registration_id uuid NOT NULL UNIQUE REFERENCES registrations(id),
  event_id        uuid NOT NULL,
  user_id         uuid NOT NULL REFERENCES users(id),
  ticket_type_id  uuid NOT NULL,
  kid             text NOT NULL REFERENCES ticket_signing_keys(kid),
  status          text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','revoked')),
  issued_at       timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  revoked_at      timestamptz,
  revoked_reason  text,
  revoked_by      uuid REFERENCES users(id),
  email_sent_at   timestamptz,
  FOREIGN KEY (registration_id, event_id) REFERENCES registrations (id, event_id),
  FOREIGN KEY (ticket_type_id, event_id) REFERENCES ticket_types (id, event_id),
  UNIQUE (id, event_id),
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);
CREATE INDEX tickets_user_idx ON tickets (user_id);
CREATE INDEX tickets_event_revoked_idx ON tickets (event_id) WHERE status = 'revoked';

-- ======================================================================
-- Module 06: gates, devices, scans, attendance, conflicts, certificates
-- ======================================================================
CREATE TABLE gates (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name     text NOT NULL,
  capacity int CHECK (capacity IS NULL OR capacity > 0),
  status   text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  UNIQUE (event_id, name),
  UNIQUE (id, event_id)
);

CREATE TABLE gate_ticket_types (
  gate_id        uuid NOT NULL,
  ticket_type_id uuid NOT NULL,
  event_id       uuid NOT NULL,
  PRIMARY KEY (gate_id, ticket_type_id),
  FOREIGN KEY (gate_id, event_id) REFERENCES gates (id, event_id) ON DELETE CASCADE,
  FOREIGN KEY (ticket_type_id, event_id) REFERENCES ticket_types (id, event_id) ON DELETE CASCADE
);

CREATE TABLE gate_assignments (
  gate_id     uuid NOT NULL REFERENCES gates(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id),
  assigned_by uuid NOT NULL REFERENCES users(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (gate_id, user_id)
);
CREATE INDEX gate_assignments_user_idx ON gate_assignments (user_id);

CREATE TABLE scanner_devices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id     uuid NOT NULL,
  gate_id      uuid NOT NULL,
  name         text NOT NULL,
  public_key   text NOT NULL,                              -- device-held key; signs sync batches
  token_hash   bytea NOT NULL UNIQUE,                      -- device bearer token, hashed
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  enrolled_by  uuid REFERENCES users(id),
  enrolled_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  revoked_at   timestamptz,
  FOREIGN KEY (gate_id, event_id) REFERENCES gates (id, event_id) ON DELETE CASCADE,
  UNIQUE (id, event_id)
);
CREATE INDEX scanner_devices_gate_idx ON scanner_devices (gate_id);

CREATE TABLE device_enrollment_codes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gate_id    uuid NOT NULL REFERENCES gates(id) ON DELETE CASCADE,
  code_hash  bytea NOT NULL UNIQUE,
  created_by uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);

-- Every scan attempt (accepted or rejected) is one immutable row. scan_id is generated on the device,
-- so re-uploading a batch can never create a second row: that is the idempotency guarantee.
CREATE TABLE scan_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scan_id     uuid NOT NULL UNIQUE,
  event_id    uuid NOT NULL REFERENCES events(id),
  gate_id     uuid NOT NULL,
  device_id   uuid REFERENCES scanner_devices(id),
  ticket_id   uuid,                                        -- NULL when the token could not be resolved
  direction   text NOT NULL CHECK (direction IN ('entry','exit')),
  method      text NOT NULL CHECK (method IN ('qr_online','qr_offline','manual')),
  result      text NOT NULL CHECK (result IN ('accepted','duplicate','wrong_gate','expired','revoked','invalid_signature','unknown_ticket','wrong_event','gate_full','not_admitted')),
  local_result text,                                       -- what the device decided offline, kept for conflict analysis
  scanned_at  timestamptz NOT NULL,                        -- device clock (untrusted for ordering across devices)
  received_at timestamptz NOT NULL DEFAULT now(),          -- server clock
  FOREIGN KEY (gate_id, event_id) REFERENCES gates (id, event_id),
  FOREIGN KEY (ticket_id, event_id) REFERENCES tickets (id, event_id)
);
CREATE INDEX scan_events_ticket_idx ON scan_events (ticket_id, received_at);
CREATE INDEX scan_events_event_idx ON scan_events (event_id, received_at);

CREATE TABLE attendance_records (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id        uuid NOT NULL REFERENCES events(id),
  registration_id uuid NOT NULL,
  ticket_id       uuid,                                    -- NULL for manual attendance without a ticket
  gate_id         uuid NOT NULL,
  scan_event_id   uuid UNIQUE REFERENCES scan_events(id),  -- NULL for manual attendance
  direction       text NOT NULL CHECK (direction IN ('entry','exit')),
  method          text NOT NULL CHECK (method IN ('qr_online','qr_offline','manual')),
  marked_by       uuid REFERENCES users(id),               -- required for manual
  manual_reason   text,
  occurred_at     timestamptz NOT NULL,
  FOREIGN KEY (registration_id, event_id) REFERENCES registrations (id, event_id),
  FOREIGN KEY (gate_id, event_id) REFERENCES gates (id, event_id),
  CHECK (method <> 'manual' OR (marked_by IS NOT NULL AND manual_reason IS NOT NULL)),
  CHECK (method = 'manual' OR scan_event_id IS NOT NULL)
);
CREATE INDEX attendance_event_idx ON attendance_records (event_id, occurred_at);
CREATE INDEX attendance_registration_idx ON attendance_records (registration_id, occurred_at);
CREATE INDEX attendance_gate_idx ON attendance_records (gate_id, direction);

CREATE TABLE scan_conflicts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id     uuid NOT NULL REFERENCES events(id),
  ticket_id    uuid,
  kind         text NOT NULL CHECK (kind IN ('duplicate_entry','wrong_gate','revoked_ticket','expired_ticket','offline_double_entry','headcount_mismatch')),
  scan_ids     uuid[] NOT NULL DEFAULT '{}',
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  detected_at  timestamptz NOT NULL DEFAULT now(),
  resolved_by  uuid REFERENCES users(id),
  resolved_at  timestamptz,
  resolution_note text,
  FOREIGN KEY (ticket_id, event_id) REFERENCES tickets (id, event_id)
);
CREATE INDEX scan_conflicts_event_idx ON scan_conflicts (event_id, status);

CREATE TABLE certificates (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id          uuid NOT NULL REFERENCES events(id),
  user_id           uuid NOT NULL REFERENCES users(id),
  registration_id   uuid NOT NULL UNIQUE REFERENCES registrations(id),   -- at most one certificate per registration
  verification_code text NOT NULL UNIQUE,
  s3_key            text,
  issued_at         timestamptz NOT NULL DEFAULT now(),
  revoked_at        timestamptz
);
CREATE INDEX certificates_user_idx ON certificates (user_id);

-- ======================================================================
-- Module 07: notifications, announcements, chat, Q&A, polls
-- ======================================================================
CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category   text NOT NULL CHECK (category IN ('registration','event_update','announcement','organizer_followed','chat_mention','moderation')),
  event_id   uuid REFERENCES events(id) ON DELETE CASCADE,
  title      text NOT NULL,
  body       text NOT NULL,
  payload    jsonb NOT NULL DEFAULT '{}',
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;

CREATE TABLE notification_deliveries (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id     uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  channel             text NOT NULL CHECK (channel IN ('email','in_app')),
  status              text NOT NULL CHECK (status IN ('queued','sent','failed','bounced','complained')),
  provider_message_id text,
  attempts            int NOT NULL DEFAULT 0,
  last_error          text,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (notification_id, channel)
);

CREATE TABLE notification_preferences (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('registration','event_update','announcement','organizer_followed','chat_mention','moderation')),
  channel  text NOT NULL CHECK (channel IN ('email','in_app')),
  enabled  boolean NOT NULL,
  PRIMARY KEY (user_id, category, channel)
);

CREATE TABLE event_announcements (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id   uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  author_id  uuid NOT NULL REFERENCES users(id),
  title      text NOT NULL,
  body       text NOT NULL,
  pinned_at  timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, event_id)
);
CREATE INDEX event_announcements_event_idx ON event_announcements (event_id, pinned_at DESC NULLS LAST, created_at DESC);

CREATE TABLE chat_rooms (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,   -- exactly one room per event
  status   text NOT NULL DEFAULT 'open' CHECK (status IN ('open','locked','closed'))
);

CREATE TABLE chat_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id    uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  event_id   uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  status     text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden','deleted')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_room_idx ON chat_messages (room_id, created_at DESC);

CREATE TABLE chat_mutes (
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  until    timestamptz NOT NULL,
  muted_by uuid NOT NULL REFERENCES users(id),
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE event_questions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id),
  body        text NOT NULL,
  answer      text,
  answered_by uuid REFERENCES users(id),
  answered_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE event_question_upvotes (
  question_id uuid NOT NULL REFERENCES event_questions(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (question_id, user_id)
);

CREATE TABLE polls (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id   uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  question   text NOT NULL,
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE poll_options (
  id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id uuid NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  label   text NOT NULL,
  UNIQUE (id, poll_id)
);
CREATE TABLE poll_votes (
  poll_id   uuid NOT NULL,
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  option_id uuid NOT NULL,
  voted_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, user_id),                          -- one vote per user per poll
  FOREIGN KEY (option_id, poll_id) REFERENCES poll_options (id, poll_id) ON DELETE CASCADE
);

-- ======================================================================
-- Module 08: event knowledge base (per-event isolation), FAQs, assistant
-- Embeddings are added by 0002_vector.sql (requires the pgvector extension).
-- ======================================================================
CREATE TABLE event_faqs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  question    text NOT NULL,
  answer      text NOT NULL,
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','archived')),
  created_by  uuid NOT NULL REFERENCES users(id),
  approved_by uuid REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, event_id),
  CHECK (status <> 'approved' OR approved_by IS NOT NULL)
);

CREATE TABLE event_knowledge_versions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id   uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  version    int NOT NULL,
  status     text NOT NULL DEFAULT 'building' CHECK (status IN ('building','active','superseded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, version),
  UNIQUE (id, event_id)
);
CREATE UNIQUE INDEX event_knowledge_one_active ON event_knowledge_versions (event_id) WHERE status = 'active';

-- source_kind admits only confirmed/approved sources: there is deliberately NO 'poster_extraction' kind,
-- so raw OCR/AI output cannot be stored as knowledge even by a buggy caller.
CREATE TABLE event_knowledge_documents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id     uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  version_id   uuid NOT NULL,
  source_kind  text NOT NULL CHECK (source_kind IN ('event_details','announcement','faq')),
  source_id    uuid NOT NULL,
  title        text NOT NULL,
  content      text NOT NULL,
  content_sha256 bytea NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (version_id, event_id) REFERENCES event_knowledge_versions (id, event_id) ON DELETE CASCADE,   -- version must belong to the same event
  UNIQUE (id, event_id),
  UNIQUE (version_id, source_kind, source_id)
);
CREATE INDEX event_knowledge_documents_idx ON event_knowledge_documents (event_id, version_id);

CREATE TABLE event_knowledge_chunks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    uuid NOT NULL,
  document_id uuid NOT NULL,
  chunk_index int NOT NULL,
  content     text NOT NULL,
  FOREIGN KEY (document_id, event_id) REFERENCES event_knowledge_documents (id, event_id) ON DELETE CASCADE, -- chunk cannot point at another event's document
  UNIQUE (document_id, chunk_index)
);
CREATE INDEX event_knowledge_chunks_event_idx ON event_knowledge_chunks (event_id);

CREATE TABLE assistant_conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id   uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, event_id)
);
CREATE TABLE assistant_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL,
  event_id        uuid NOT NULL,
  role            text NOT NULL CHECK (role IN ('user','assistant')),
  content         text NOT NULL,
  answered        boolean,                                  -- assistant rows: false = unknown-answer
  citations       jsonb NOT NULL DEFAULT '[]',              -- [{documentId, sourceKind, title}]
  helpful         boolean,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conversation_id, event_id) REFERENCES assistant_conversations (id, event_id) ON DELETE CASCADE
);
CREATE INDEX assistant_messages_conv_idx ON assistant_messages (conversation_id, created_at);

CREATE TABLE unanswered_questions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  message_id    uuid NOT NULL UNIQUE REFERENCES assistant_messages(id) ON DELETE CASCADE,
  question      text NOT NULL,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','dismissed')),
  forwarded_at  timestamptz,
  answer        text,
  answered_by   uuid REFERENCES users(id),
  faq_id        uuid,
  asked_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (faq_id, event_id) REFERENCES event_faqs (id, event_id)
);
CREATE INDEX unanswered_open_idx ON unanswered_questions (event_id) WHERE status = 'open';

-- ======================================================================
-- Module 09: analytics
-- ======================================================================
CREATE TABLE analytics_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id    uuid REFERENCES events(id) ON DELETE CASCADE,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  kind        text NOT NULL,                                -- e.g. event_viewed, chat_opened, assistant_asked
  props       jsonb NOT NULL DEFAULT '{}',
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX analytics_events_idx ON analytics_events (event_id, kind, occurred_at);

CREATE TABLE analytics_event_daily (
  event_id  uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  day       date NOT NULL,
  metric    text NOT NULL,
  dimension text NOT NULL DEFAULT '',
  value     numeric NOT NULL,
  PRIMARY KEY (event_id, day, metric, dimension)
);

CREATE TABLE report_exports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by uuid NOT NULL REFERENCES users(id),
  type         text NOT NULL CHECK (type IN ('attendance','registrations','scan_conflicts','engagement','assistant')),
  event_id     uuid REFERENCES events(id) ON DELETE CASCADE,
  params       jsonb NOT NULL DEFAULT '{}',
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','ready','failed')),
  s3_key       text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

-- ======================================================================
-- Module 10/11: reports (complaints), audit logs, outbox
-- ======================================================================
CREATE TABLE reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES users(id),
  target_type text NOT NULL CHECK (target_type IN ('chat_message','event','organizer','user')),
  target_id   uuid NOT NULL,
  reason      text NOT NULL,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  resolved_by uuid REFERENCES users(id),
  resolved_at timestamptz,
  resolution_note text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reports_open_idx ON reports (created_at) WHERE status = 'open';
CREATE INDEX reports_target_idx ON reports (target_type, target_id);

CREATE TABLE audit_logs (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category        text NOT NULL CHECK (category IN ('auth','admin','scan','system')),
  action          text NOT NULL,
  actor_user_id   uuid,                                    -- no FK: audit rows must outlive users
  actor_device_id uuid,
  target_type     text,
  target_id       text,
  ip              inet,
  metadata        jsonb NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_idx ON audit_logs (category, created_at DESC);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_user_id, created_at DESC);

CREATE FUNCTION audit_logs_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END $$;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_immutable();

-- Transactional outbox: domain events are written with the business change and published to EventBridge by a relay.
CREATE TABLE outbox_events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type         text NOT NULL,
  aggregate_id uuid NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX outbox_unpublished_idx ON outbox_events (id) WHERE published_at IS NULL;
