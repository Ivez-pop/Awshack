-- Module 07: event communication & notifications. Additive changes to the tables 0001 created for this module.
-- Existing rows keep their meaning: announcements already stored count as published, polls already stored keep their status.

-- Notifications ---------------------------------------------------------------------------------------------------
-- One notification per (user, dedupe_key): re-processing the same domain event never notifies anyone twice.
ALTER TABLE notifications ADD COLUMN dedupe_key text;
ALTER TABLE notifications ADD CONSTRAINT notifications_dedupe_key UNIQUE (user_id, dedupe_key);

-- Email retries: a queued delivery is attempted when next_attempt_at has passed.
ALTER TABLE notification_deliveries
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN created_at      timestamptz NOT NULL DEFAULT now();
CREATE INDEX notification_deliveries_due_idx ON notification_deliveries (next_attempt_at) WHERE status = 'queued';

-- Outbox consumption by the notifications worker. published_at stays reserved for the planned EventBridge relay.
ALTER TABLE outbox_events
  ADD COLUMN notified_at  timestamptz,
  ADD COLUMN notify_error text;
CREATE INDEX outbox_unnotified_idx ON outbox_events (id) WHERE notified_at IS NULL;

-- Announcements -----------------------------------------------------------------------------------------------------
ALTER TABLE event_announcements
  ADD COLUMN status            text NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published')),
  ADD COLUMN notify_registrants boolean NOT NULL DEFAULT true,
  ADD COLUMN published_at      timestamptz,
  ADD COLUMN updated_at        timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN deleted_at        timestamptz;
UPDATE event_announcements SET published_at = created_at WHERE published_at IS NULL;
ALTER TABLE event_announcements ALTER COLUMN status SET DEFAULT 'draft';

-- Chat ---------------------------------------------------------------------------------------------------------------
ALTER TABLE chat_messages
  ADD COLUMN moderated_by uuid REFERENCES users(id),
  ADD COLUMN moderated_at timestamptz;
CREATE INDEX chat_messages_event_idx ON chat_messages (event_id, created_at DESC, id DESC);

-- Q&A ----------------------------------------------------------------------------------------------------------------
ALTER TABLE event_questions
  ADD COLUMN status       text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden','deleted')),
  ADD COLUMN pinned_at    timestamptz,
  ADD COLUMN moderated_by uuid REFERENCES users(id),
  ADD COLUMN moderated_at timestamptz;
CREATE INDEX event_questions_event_idx ON event_questions (event_id, created_at DESC, id DESC);

-- Reports: questions and answers can be reported; one open report per reporter and target.
ALTER TABLE reports DROP CONSTRAINT reports_target_type_check;
ALTER TABLE reports ADD CONSTRAINT reports_target_type_check CHECK (target_type IN ('chat_message','event','organizer','user','event_question'));
CREATE UNIQUE INDEX reports_open_per_reporter_idx ON reports (reporter_id, target_type, target_id) WHERE status = 'open';

-- Polls --------------------------------------------------------------------------------------------------------------
ALTER TABLE polls DROP CONSTRAINT polls_status_check;
ALTER TABLE polls ADD CONSTRAINT polls_status_check CHECK (status IN ('draft','open','closed'));
ALTER TABLE polls ALTER COLUMN status SET DEFAULT 'draft';
ALTER TABLE polls
  ADD COLUMN results_visibility   text NOT NULL DEFAULT 'live' CHECK (results_visibility IN ('live','after_close','manual')),
  ADD COLUMN opened_at            timestamptz,
  ADD COLUMN closed_at            timestamptz,
  ADD COLUMN results_published_at timestamptz;
ALTER TABLE poll_options ADD COLUMN position smallint NOT NULL DEFAULT 0;
CREATE INDEX polls_event_idx ON polls (event_id, created_at DESC, id DESC);
CREATE INDEX poll_votes_option_idx ON poll_votes (option_id);
