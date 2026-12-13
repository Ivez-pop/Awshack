# Modules

All eleven modules are equal parts of the product. For each: scope (from the product definition), code location, boundaries, data it owns, and what exists today. "Specified" = routes in OpenAPI that answer 501. Route lists are generated into `docs/api/openapi/NN-*.json`.

## Module 01 — Authentication & Role Management
- **Scope:** student/organizer/volunteer/faculty/admin roles; registration, login, college-email verification, password recovery, sessions; multiple roles per user; RBAC; event ownership authorization; profile management.
- **Code:** `backend/src/modules/auth` (routes, `UserRepository`, `SessionRepository`, `IdentityProvider` port); guard and ownership hook in `backend/src/middleware`.
- **Boundaries:** identity provider owns credentials and tokens; this module owns roles/profile/suspension. Event ownership is *resolved* via organizer membership (`OwnershipResolver`), not stored here.
- **Data:** `users`, `user_roles`, `student_profiles`, `faculty_profiles`, `user_sessions`.
- **Exists:** request/response contracts (+ tests: college email domain, no self-admin), route guard and role check (tested through the API). **Specified:** 15 routes. **Not implemented:** everything behind the port.

## Module 02 — Organizer Profiles & Social Networking
- **Scope:** organizer profiles, society info, logo, verification request, follow/unfollow with duplicate prevention, follower lists and statistics, per-follow notification preferences.
- **Code:** `backend/src/modules/organizers`. **Boundaries:** verification *decisions* are Module 10; fan-out of follower notifications is Module 07 via `organizer.followed`/`event.published`.
- **Data:** `organizers`, `organizer_members`, `organizer_verifications`, `organizer_followers` (composite PK ⇒ no duplicate follows; tested).
- **Exists:** contracts, repository ports, DB constraints. **Specified:** 12 routes.

## Module 03 — Event Management & Publishing
- **Scope:** create/edit events, categories, posters/banners, venue and schedule, capacity, ticket types and eligibility, registration window, lifecycle, approval workflow, publish/cancel, participant CSV import, discovery/filtering, modification notifications.
- **Code:** `backend/src/modules/events`. Lifecycle table `EVENT_TRANSITIONS` (tested: no publish without approval, terminal states).
- **Boundaries:** never calls OCR/AI; poster data arrives only via `ConfirmedEventUpdater` after organizer confirmation. Emits `event.published|updated|cancelled`.
- **Data:** `events`, `event_schedules`, `ticket_types`, `event_posters`.
- **Specified:** 13 routes.

## Module 04 — AI Poster Scanner & Automatic Event Creation
- **Scope:** JPEG/PNG/PDF upload, OCR, structured extraction (title, date, time, venue, eligibility, schedule, registration info), confidence, source text, missing/conflicting detection, form population, organizer review/confirmation, poster version comparison, confirmed updates.
- **Code:** `backend/src/modules/poster-ai`. Three separate ports: `OcrEngine` (Textract planned), `FieldExtractor` (Bedrock planned), `ConfirmedEventUpdater` (events).
- **Implemented & tested:** `validateCandidates` (drops model output whose source text is not in the OCR text or whose confidence is invalid) and `detectIssues` (missing required fields, conflicting values).
- **Rule:** extraction rows are suggestions. Only `confirm` copies reviewed values to the event, and only then may Module 08 ingest them (as `event_details`).
- **Data:** `event_posters`, `poster_extractions`, `poster_extraction_fields`, `poster_extraction_issues`. **Specified:** 7 routes.

## Module 05 — Registration & Smart QR Ticketing
- **Scope:** register/cancel, status, capacity enforcement, waitlist, unique QR tickets, authenticated payloads, validity and revocation, ticket email, student ticket dashboard, offline ticket access.
- **Code:** `backend/src/modules/ticketing`; token codec in `backend/src/shared/ticket-token.ts` (Ed25519, WebCrypto).
- **Implemented & tested:** token sign/verify (tamper, wrong key, unknown kid, expiry, wrong event, malformed). **Designed:** atomic capacity claim (`UPDATE … WHERE registered_count < capacity`, verified in SQL tests), waitlist order, ticket identity.
- **Boundaries:** only module touching registrations/tickets. Exposes verification to `gates` via `TicketVerifier`. Signing key stays in KMS behind `TicketSigner`.
- **Data:** `registrations`, `waitlist_entries`, `tickets`, `ticket_signing_keys`. **Specified:** 13 routes.

## Module 06 — Smart Gate Management & Attendance
- **Scope:** gates and capacity, ticket-type allocation, volunteer assignment, scanner device authentication, QR scanning, online/offline validation, duplicate/wrong-gate/expired/revoked detection, offline sync, conflict reporting, manual fallback, live headcount, entry/exit, faculty CSV, certificates, scan audit.
- **Code:** `backend/src/modules/gates` (gate management, device trust, scan processing) (the scanner client is future frontend work). Ticket validity only through `TicketVerifier`; the three concerns stay separate.
- **Implemented & tested:** scan contract (client-generated `scanId`), DB idempotency (`scan_events.scan_id` unique), scanner-side checks are future frontend work.
- **Not covered offline:** see *Offline limits* in SECURITY.md. **Data:** `gates`, `gate_ticket_types`, `gate_assignments`, `scanner_devices`, `device_enrollment_codes`, `scan_events`, `attendance_records`, `scan_conflicts`, `certificates`. **Specified:** 20 routes.

## Module 07 — Event Communication & Notifications
- **Scope:** announcements (pinning), email and in-app notifications, registration/modification/follower notifications, preferences, per-event live chat, real-time messaging, Q&A, reporting and moderation, polls.
- **Code:** `backend/src/modules/notifications`: `access.ts` (who may do what), `rooms-service.ts` (announcements, chat, Q&A, polls), `inbox-service.ts` (inbox, preferences), `worker.ts` (outbox fan-out, email retries), `ses-email-sender.ts` (`EmailSender` on SES). Shared: `shared/event-access.ts` (also used by Module 09), `shared/outbox.ts`, `shared/cursor.ts`.
- **Data:** `notifications`, `notification_deliveries`, `notification_preferences`, `event_announcements`, `chat_rooms`, `chat_messages`, `chat_mutes`, `event_questions`, `event_question_upvotes`, `polls`, `poll_options`, `poll_votes`; reads `organizer_followers` (per-organizer switches), writes `reports` (Module 10 queue) and consumes `outbox_events`. Migration `0004_communication.sql`.
- **Implemented (PostgreSQL, wired by `compose.ts` when `DATABASE_URL` and the AWS settings are set):** 33 operations (including unpublish), plus Module 02's `PATCH /v1/organizers/{organizerId}/follow`. Tested in `backend/tests/modules/notifications`.
- **Not implemented:** `GET /v1/events/{eventId}/chat/ws` (WebSocket, 501). Clients poll `GET …/chat/messages?after=<createdAt>`. No producer emits `registration.*` or `event.*` events yet (Modules 03 and 05 do not write PostgreSQL); the worker consumes them as soon as one does.

**Permissions** (decided from the database on each call; outside the event ⇒ 404, inside without the right ⇒ 403):

| | Read rooms | Post chat, ask, upvote | Vote | Manage (announce, answer, pin, hide, mute, polls) |
|---|---|---|---|---|
| Confirmed registrant | ✓ | ✓ | ✓ | |
| Organizer member (organizer role) | ✓ | ✓ | | ✓ |
| Faculty assigned to the event | ✓ | | | |
| Admin | ✓ | ✓ | | ✓ |
| Volunteer, waitlisted, cancelled, others | only as a confirmed registrant | | | |

Published announcements of published, completed or cancelled events are public. Abuse limits: per-IP route limits (posting 30/min, reports 10/min, voting 30/min), plus per-participant flood control in each event (10 chat messages per 30 s, 5 questions per 10 min; organizers and admins exempt). Chat posting and new questions are allowed only while the event is `published`; afterwards rooms are read-only and are kept with the event (deleted with it).

**Notifications.** Producers write a domain event to `outbox_events` in their own transaction (`emitDomainEvent`). The worker (in the API process, every `NOTIFICATION_WORKER_INTERVAL_SECONDS`, and immediately after an announcement is published) turns each event into one notification per recipient, unique on `(user_id, dedupe_key)`, plus a delivery per allowed channel: `in_app` is `sent` on creation, `email` is `queued`.

| Domain event | Recipients | Category | Mandatory |
|---|---|---|---|
| `registration.confirmed` / `registration.cancelled` | the registrant | registration | yes |
| `event.updated` with `starts_at`/`ends_at` (rescheduled, or `postponed`) or `venue_*` changed | confirmed and waitlisted registrants | event_update | yes |
| `event.cancelled` | confirmed and waitlisted registrants | event_update | yes |
| `event.published` | followers of the organizer | organizer_followed | no |
| `announcement.published` (with `notifyRegistrants`) | confirmed registrants | announcement | no |

Optional notifications need the channel enabled in the user's preferences (default: enabled) and, for followers, the follow's `notify_email`/`notify_in_app`. Mandatory ones ignore both, and the preference API refuses to disable them (422). Email: claimed with a 15-minute lease (`FOR UPDATE SKIP LOCKED`), retried after 1 min, 5 min, 30 min and 2 h, then `failed`; provider 4xx (except 429) fail at once; `last_error` keeps the provider's message. Malformed outbox events are marked consumed with `notify_error`. A database failure rolls back that event's notifications, records `Retrying: …` in `notify_error` and moves the event behind the others, so it cannot block the queue; it is retried every run. Only a provider error counts as a failed send: if recording a successful send fails, the delivery keeps its claim and is retried when the lease expires (at-least-once; a duplicate email is possible in that case, a lost one is not).

**Polls.** Single choice; one `poll_votes` row per voter (primary key), a second vote replaces the first; counts are computed from the rows. `resultsVisibility`: `live` (while open), `after_close`, `manual` (after `results/publish`); organizers always see counts. Draft → open → closed; closed polls are not reopened.

**WebSocket contract (planned, not implemented).** API Gateway WebSocket API (the API runs on Lambda/HTTP API, where an in-process hub is impossible). Connect with the Cognito access token in `Sec-WebSocket-Protocol`; client sends `{"type":"subscribe","eventId"}`, answered `subscribed` or `error` after the same read check as REST. Server frames carry the REST response object: `message.created`, `message.hidden`, `question.created`, `question.answered`, `question.pinned`, `poll.opened`, `poll.updated` (counts only when visible to that connection), `poll.closed`, `announcement.published`, `announcement.pinned`. REST remains the only write path.

## Module 08 — Event-Specific AI Assistant & Knowledge Base
- **Scope:** per-event knowledge from verified info, approved announcements and FAQs, conversational assistant with follow-ups, RAG, grounded answers, unknown-answer detection and forwarding, FAQ management, versioning, refresh after confirmed updates, event-level isolation.
- **Code:** `backend/src/modules/event-assistant`: `KnowledgeStore` (every method takes `eventId`; no cross-event search), `Embedder`, `AnswerGenerator` (Bedrock planned). One shared base model; no per-event training.
- **Implemented & tested:** `isIngestible` (unconfirmed OCR data never ingestible); DB isolation (composite FKs, no `poster_extraction` source kind, single active version per event).
- **Data:** `event_faqs`, `event_knowledge_versions|documents|chunks`, `assistant_conversations|messages`, `unanswered_questions`. Vector column and row-level security: `0002_vector.sql`. **Specified:** 10 routes.

## Module 09 — Dashboards & Analytics
- **Scope:** five role dashboards; registration, ticket, attendance, no-show, gate-wise, conflict, engagement and chatbot analytics; CSV reports.
- **Code:** `backend/src/modules/analytics`: `routes`/`schemas` (contracts), `access` (resource-level authorization), `pg-repository` (SQL aggregation), `service`, `handlers`. Read-only over the other modules' tables; nothing is copied. `toCsv` quotes and neutralises formulas.
- **Data:** reads `registrations`, `tickets`, `attendance_records`, `scan_events`, `scan_conflicts`, `gates`, `organizer_followers`, `assistant_*`, `unanswered_questions`, `analytics_events`, `users`, `organizers`, `events`. Migration `0003_analytics.sql` adds `event_faculty` (which events a faculty member may see) and report indexes.
- **Implemented (PostgreSQL, wired when `DATABASE_URL` is set; tested on embedded PostgreSQL with fabricated data):** student, organizer, faculty and admin dashboards; `studentHistory`; `eventMetric` (all 8 metrics); `gateReport`; `participantReport`; `attendanceCsv`; `scanConflicts`; `organizerFollowers`; `assistantStats`; `unansweredQuestions`.
- **Still specified only (501):** volunteer dashboard and asynchronous exports (`createExport`, `getExport`; no S3 adapter).
- **Definitions.** *Attended*: confirmed registration with at least one `entry` attendance record (scan or approved manual correction). *No-show*: confirmed registration, ticket not revoked, event `completed`, no entry record; never for upcoming, ongoing or cancelled events, or cancelled and waitlisted registrations. *Valid ticket*: not revoked and its registration still confirmed (a cancelled registration's ticket reports `inactive`). Attendance % = attended / confirmed; no-show % = no-shows / confirmed registrations of completed events. *Ongoing* is derived from the clock (`published` and started) because the schema has no `ongoing` status. *Active user*: an active account with a session refresh, registration, assistant conversation or tracked engagement event inside the window (default 30 days). Scan attempts are never counted as entries; entries come from attendance records.
- **Access.** Roles come from the verified token; the database decides scope. Organizers: events of organizers they belong to. Faculty: events in `event_faculty`, attendance outcomes only. Admins: all. Anything outside the caller's scope answers 404. Reports return names and enrolment numbers at most, never emails, and chatbot analytics never include who asked.
- **Limitations.** Live gate data of the serverless flow is in DynamoDB and is not reported here until registration and gates write to PostgreSQL. No endpoint assigns faculty to events yet (`event_faculty` is written by administration). Unfollows are not recorded, so follower history is rebuilt from current followers. A conflict stores a single resolution, so its history is detection plus that outcome. The web chatbot in `frontend/src` keeps its state locally; only the server-side assistant tables are measured. Scan times are device clocks. Organizer, faculty and follower reports compute totals and event-wise rows from one per-event aggregation; no response is cached, so every request reflects current registrations, attendance and conflicts. Admin totals aggregate the whole platform on each request (about 1 s on 100k registrations in embedded PostgreSQL); `analytics_event_daily` rollups are the planned remedy if that grows.

## Module 10 — Administration & Moderation
- **Scope:** organizer verification, event approval/rejection, event moderation, user suspension, reports/complaints, activity monitoring, audit operations.
- **Code:** `backend/src/modules/administration`. Decisions are applied through the owning modules' interfaces; every action appends to the audit log (`AuditLog`, append-only, enforced by trigger and tested).
- **Data:** `reports`, `audit_logs`. **Specified:** 12 routes, all admin-only except filing a report (tested).

## Module 11 — Security, Infrastructure & Operations
- **Scope:** centralized errors, input validation, rate limiting, secret management, least privilege, encryption, secure uploads, auth and admin audit logs, ticket-key protection, error monitoring, health checks, backup/recovery.
- **Code:** `backend/src/middleware/*` (error envelope, auth/role/ownership guard, validation, helmet/CORS/rate limit, `/health`, `/ready`), `infrastructure/` (SQL, IAM/KMS templates), `backend/src/config`.
- **Implemented & tested:** error envelope and no internal leakage, request ids, rate limits (global + per-route), security headers, readiness aggregation, config validation.
- **Designed only:** secret retrieval from Secrets Manager, KMS key policy, S3 upload scanning, encryption settings, alarms, backups — see `AWS_ARCHITECTURE.md` and `SECURITY.md`.
