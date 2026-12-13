-- Module 09 (Dashboards & Analytics): one new table and the indexes the report queries need.
-- Analytics reads the authoritative tables; nothing here duplicates registration, ticket, attendance or follower data.

-- Faculty may only see events they are assigned to. Without this relation "authorized faculty access" cannot be enforced.
CREATE TABLE event_faculty (
  event_id    uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_by uuid NOT NULL REFERENCES users(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX event_faculty_user_idx ON event_faculty (user_id);

COMMENT ON COLUMN scan_conflicts.scan_ids IS 'scan_events.scan_id values (the device-generated idempotency key), not scan_events.id';

-- Time-ranged and per-event aggregates. Existing indexes are reused wherever they already cover the access path.
CREATE INDEX registrations_created_idx ON registrations (created_at);
CREATE INDEX scan_events_event_scanned_idx ON scan_events (event_id, scanned_at);
CREATE INDEX attendance_occurred_idx ON attendance_records (occurred_at) WHERE direction = 'entry';
CREATE INDEX scan_conflicts_event_detected_idx ON scan_conflicts (event_id, detected_at DESC);
CREATE INDEX scan_conflicts_open_idx ON scan_conflicts (detected_at DESC) WHERE status = 'open';
CREATE INDEX assistant_messages_event_idx ON assistant_messages (event_id, created_at);
CREATE INDEX assistant_conversations_created_idx ON assistant_conversations (created_at);
CREATE INDEX unanswered_event_asked_idx ON unanswered_questions (event_id, asked_at DESC);
CREATE INDEX analytics_events_occurred_idx ON analytics_events (occurred_at);
CREATE INDEX organizer_followers_followed_idx ON organizer_followers (organizer_id, followed_at);
CREATE INDEX user_sessions_last_seen_idx ON user_sessions (last_seen_at);
CREATE INDEX users_created_idx ON users (created_at);
CREATE INDEX organizers_created_idx ON organizers (created_at);
