# Database design

PostgreSQL 15+, single schema, SQL migrations in `infrastructure/database/migrations`. The migration is executed against an embedded PostgreSQL in `backend/tests/database/schema.test.ts`, so the invariants below are verified, not just described.

## Conventions

- UUID primary keys (`gen_random_uuid()`), `timestamptz` everywhere, `citext` for emails.
- Enumerations are `CHECK (col IN (...))`, mirroring `backend/src/shared/types.ts` (checked by `enums-in-sync.test.ts`).
- Composite foreign keys `(child_id, event_id) → parent(id, event_id)` keep related rows inside one event. This is the structural basis of event isolation.
- Audit and scan rows are append-only or idempotent by construction.
- No PII beyond email, display name and optional enrolment number. Fabricated data only in tests and fixtures.

## Entities by module

| Module | Tables |
| --- | --- |
| 01 Auth | `users`, `user_roles`, `student_profiles`, `faculty_profiles`, `user_sessions` |
| 02 Organizers | `organizers`, `organizer_members`, `organizer_verifications`, `organizer_followers` |
| 03 Events | `events`, `event_schedules`, `ticket_types`, `event_posters` |
| 04 Poster AI | `poster_extractions`, `poster_extraction_fields`, `poster_extraction_issues` |
| 05 Ticketing | `registrations`, `waitlist_entries`, `tickets`, `ticket_signing_keys` |
| 06 Gates | `gates`, `gate_ticket_types`, `gate_assignments`, `scanner_devices`, `device_enrollment_codes`, `scan_events`, `attendance_records`, `scan_conflicts`, `certificates` |
| 07 Notifications | `notifications`, `notification_deliveries`, `notification_preferences`, `event_announcements`, `chat_rooms`, `chat_messages`, `chat_mutes`, `event_questions`, `event_question_upvotes`, `polls`, `poll_options`, `poll_votes`; additions in migration `0004_communication.sql`: notification dedupe key and email retry schedule, announcement status/soft delete, question status and pinning, poll draft state and result visibility, moderation columns, `outbox_events.notified_at` |
| 08 Assistant | `event_faqs`, `event_knowledge_versions`, `event_knowledge_documents`, `event_knowledge_chunks`, `assistant_conversations`, `assistant_messages`, `unanswered_questions` |
| 09 Analytics | `analytics_events`, `analytics_event_daily`, `report_exports`, `event_faculty` (migration `0003_analytics.sql`) |
| 10/11 | `reports`, `audit_logs`, `outbox_events` |

## Key relationships

```
users ─< user_roles                       organizers ─< organizer_members >─ users
organizers ─< events ─< ticket_types      organizers ─< organizer_followers >─ users
events ─< event_schedules, event_posters ─< poster_extractions ─< fields, issues
events ─< registrations >─ users          registrations ─ 0..1 waitlist_entries, 0..1 tickets
events ─< gates ─< gate_ticket_types >─ ticket_types       gates ─< gate_assignments >─ users
gates ─< scanner_devices                  gates ─< scan_events ─ 0..1 attendance_records
tickets ─< scan_events, scan_conflicts    registrations ─ 0..1 certificates
events ─ 1 chat_rooms ─< chat_messages    events ─< knowledge_versions ─< documents ─< chunks
```

Event ownership: a user manages an event iff they are in `organizer_members` for `events.organizer_id`. There is no per-event owner column to drift out of sync.

## Critical invariants

### Atomic registration capacity
Capacity is claimed with one conditional statement inside the registration transaction:

```sql
UPDATE ticket_types SET registered_count = registered_count + 1
 WHERE id = $1 AND registered_count < capacity RETURNING id;
```
Zero rows ⇒ insert the registration as `waitlisted` plus a `waitlist_entries` row. Never read-then-write. `CHECK (registered_count <= capacity)` is the backstop (tested: an unconditional increment past capacity fails). `events.capacity/registered_count` provides an optional event-wide cap using the same pattern; both updates run in one transaction, taking row locks in a fixed order (event row, then ticket-type row) to avoid deadlocks. Cancellation decrements and promotes the lowest `waitlist_entries.seq` in the same transaction (`FOR UPDATE SKIP LOCKED`). Concurrency under real parallel connections is listed in `backend/tests/pending` (the embedded engine is single-connection).

`registrations` has a partial unique index `(event_id, user_id) WHERE status <> 'cancelled'` (one live registration per person) and `(user_id, idempotency_key)` so client retries cannot double-register.

### Unique ticket identifiers
`tickets.id` (UUID) is the identifier embedded in the QR token; `registration_id` is unique (one ticket per registration). Revoked tickets keep their row; `CHECK (status='revoked') = (revoked_at IS NOT NULL)`. Public verification keys live in `ticket_signing_keys` (32-byte Ed25519 key, `kid` referenced by tickets). Private keys exist only in KMS.

### Idempotent scan processing
Each device generates `scan_id` (UUID) per scan. `scan_events.scan_id` is `UNIQUE`; processing uses `INSERT … ON CONFLICT (scan_id) DO NOTHING` and returns the stored outcome when nothing is inserted (tested). Duplicate detection locks the ticket row (`SELECT … FOR UPDATE`) so two gates serialise on the same ticket. `scan_events` stores every attempt including rejected ones and the device's `local_result`; `attendance_records` stores only admitted movements. Clock caveat: `scanned_at` is the device clock; ordering across devices uses `received_at` and is only approximate (see SECURITY.md).

### Event-specific knowledge isolation
- `event_knowledge_documents(version_id, event_id)` → `event_knowledge_versions(id, event_id)`, and `event_knowledge_chunks(document_id, event_id)` → `event_knowledge_documents(id, event_id)`: a document or chunk cannot reference another event's parent (tested).
- `source_kind` allows only `event_details | announcement | faq`; there is no kind for poster extractions, so unconfirmed OCR output cannot be stored as knowledge (tested). Application gate: `isIngestible`.
- One `active` version per event (partial unique index, tested); refresh builds a new `building` version and swaps atomically.
- Queries always filter `event_id` and the active version. Defence in depth (`0002_vector.sql`): row-level security keyed on `current_setting('app.event_id')`, set with `SET LOCAL` per assistant request. RLS only binds roles that do not own the tables and do not have `BYPASSRLS`; the application role must be such a role.

### Audit log
`audit_logs` is append-only: triggers reject `UPDATE`, `DELETE`, `TRUNCATE` (tested). No FK to `users` so rows outlive accounts. Categories: `auth`, `admin`, `scan`, `system`.

### Follows
`organizer_followers` primary key `(organizer_id, user_id)` makes duplicate follows impossible (tested); follow/unfollow are idempotent upserts/deletes. Follower counts are computed (indexed), not stored, to avoid drift.

## Indexes (selected)

Discovery `events(starts_at) WHERE status='published'` + full-text GIN; `registrations(event_id,status)`, `(user_id,created_at)`; `waitlist_entries(seq) WHERE promoted_at IS NULL`; `scan_events(ticket_id,received_at)`, `(event_id,received_at)`; `attendance_records(event_id,occurred_at)`, `(gate_id,direction)`; `notifications(user_id) WHERE read_at IS NULL`; `audit_logs(category,created_at DESC)`; HNSW on `event_knowledge_chunks.embedding` (optional migration).

## Ownership and access control

| Concern | Rule |
| --- | --- |
| Table ownership | Each module writes only its own tables (README of each service lists them). Cross-module reads go through interfaces; `analytics` reads via rollups/views. |
| DB roles (planned) | `app_migrator` (owns objects, used only by migrations), `app_rw` (DML only, no DDL, no `BYPASSRLS`), `app_readonly` (analytics/replica). No superuser at runtime. |
| Row-level security | Knowledge tables (optional migration). Others rely on application checks. |
| Secrets | Credentials come from Secrets Manager; never in this repo. |
| Encryption | At rest via storage encryption (KMS-managed key), in transit via TLS (`sslmode=verify-full`). |

## Retention and recovery (design)

Automated backups with point-in-time recovery; periodic restore test. `audit_logs` retained per institutional policy, then archived to S3 (object lock). Soft-delete users (`status='deleted'`) so audit and attendance history stays consistent. Not implemented: purge jobs, partitioning of `scan_events`/`analytics_events` (consider range partitioning by month if volume demands).

## Known limits

Single-region, single primary. `0002_vector.sql` is not covered by automated tests (embedded engine lacks pgvector). Verification done by hand on a local PostgreSQL: `0001` applies cleanly via `npm run db:migrate`; the RLS policies from `0002` (with the vector lines removed) hide other events' rows from a non-owner role and expose only the `app.event_id` scope. The `vector(1024)` column and HNSW index have **never been executed** (pgvector was not available). Capacity behaviour under true concurrent connections is untested.

## DynamoDB single table (serverless gate flow only)

The gate flow stores its data in one DynamoDB table instead of PostgreSQL; the PostgreSQL schema above remains the design for the other modules. Table: `PK` (hash) + `SK` (range), on-demand, TTL attribute `ttl`.

| PK | SK | Item |
| --- | --- | --- |
| `EVENT#<e>` | `META` | event (`ownerSub` = creator's Cognito `sub`) |
| `EVENT#<e>` | `GATE#<g>` | gate, capacity, live counters `inside`, `entries` |
| `GATE#<g>` | `META` | pointer gate → event |
| `EVENT#<e>` | `TICKET#<t>` | participant, ticket, state `issued → inside → left`, entry/exit times, email status |
| `EVENT#<e>` | `EMAIL#<sha256>` | uniqueness marker: one ticket per email per event |
| `EVENT#<e>` | `SCAN#<scanId>` | every scan attempt (idempotency key = client-generated `scanId`) |
| `EVENT#<e>` | `CONFLICT#<id>` | offline double-entry conflicts |
| `EVENT#<e>` | `DEVICE#<d>` | scanner device |
| `ENROLL#<hash>` / `DEVTOKEN#<hash>` | `META` | one-time enrolment code / device credential (hashes only) |

Access patterns are all by key or `begins_with` on one partition (list gates, list tickets for export, headcount = gates). No GSIs.

Invariants (tested against DynamoDB Local in `backend/tests/api/gate-flow.test.ts`):
- **Scan once only:** entry is a transaction `[ticket: state = issued → inside] + [gate: counter +1, capacity check] + [scan record: attribute_not_exists]`. Eight concurrent scans of one ticket → exactly one admitted.
- **Idempotent scans:** the scan record is written in the same transaction; a replay returns the stored outcome (and a lost race is resolved by reading it).
- **Headcount cannot drift:** counters change only inside that transaction.
- **Unique participants per event:** the `EMAIL#` marker is created conditionally in the same transaction as the ticket.
- **One-time enrolment code:** conditional update `used = false AND expiresAtEpoch > now`.

Limits: `Query` pages are followed, but a very large event (>1 MB of tickets per read) makes the export read slow; the partition for one event is a hot key under heavy load (DynamoDB adaptive capacity helps, but gate counters are single items: ~1000 writes/s ceiling per gate item); `capacity` and `status` are DynamoDB reserved words and must be aliased in expressions.
