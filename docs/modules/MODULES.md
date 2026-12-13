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
- **Code:** `backend/src/modules/notifications`; ports `EmailSender` (SES planned), `RealtimeHub`.
- **WebSocket frames** (`GET /v1/events/{eventId}/chat/ws`): `{type:"message"|"question"|"poll"|"moderation"|"pin", payload}` server→client; client→server `{type:"message", body}`. Only registered users of the event may join; muted users are rejected server-side.
- **Data:** `notifications`, `notification_deliveries`, `notification_preferences`, `event_announcements`, `chat_rooms`, `chat_messages`, `chat_mutes`, `event_questions`, `event_question_upvotes`, `polls`, `poll_options`, `poll_votes`. **Specified:** 23 routes.

## Module 08 — Event-Specific AI Assistant & Knowledge Base
- **Scope:** per-event knowledge from verified info, approved announcements and FAQs, conversational assistant with follow-ups, RAG, grounded answers, unknown-answer detection and forwarding, FAQ management, versioning, refresh after confirmed updates, event-level isolation.
- **Code:** `backend/src/modules/event-assistant`: `KnowledgeStore` (every method takes `eventId`; no cross-event search), `Embedder`, `AnswerGenerator` (Bedrock planned). One shared base model; no per-event training.
- **Implemented & tested:** `isIngestible` (unconfirmed OCR data never ingestible); DB isolation (composite FKs, no `poster_extraction` source kind, single active version per event).
- **Data:** `event_faqs`, `event_knowledge_versions|documents|chunks`, `assistant_conversations|messages`, `unanswered_questions`. Vector column and row-level security: `0002_vector.sql`. **Specified:** 10 routes.

## Module 09 — Dashboards & Analytics
- **Scope:** five role dashboards; registration, ticket, attendance, no-show, gate-wise, conflict, engagement and chatbot analytics; CSV reports.
- **Code:** `backend/src/modules/analytics`. Read-only over other modules (rollups and views). `toCsv` is implemented and tested (quoting, formula-injection neutralisation).
- **Data:** `analytics_events`, `analytics_event_daily`, `report_exports`. **Specified:** 8 routes (dashboards + one parameterised metric route + exports).

## Module 10 — Administration & Moderation
- **Scope:** organizer verification, event approval/rejection, event moderation, user suspension, reports/complaints, activity monitoring, audit operations.
- **Code:** `backend/src/modules/administration`. Decisions are applied through the owning modules' interfaces; every action appends to the audit log (`AuditLog`, append-only, enforced by trigger and tested).
- **Data:** `reports`, `audit_logs`. **Specified:** 12 routes, all admin-only except filing a report (tested).

## Module 11 — Security, Infrastructure & Operations
- **Scope:** centralized errors, input validation, rate limiting, secret management, least privilege, encryption, secure uploads, auth and admin audit logs, ticket-key protection, error monitoring, health checks, backup/recovery.
- **Code:** `backend/src/middleware/*` (error envelope, auth/role/ownership guard, validation, helmet/CORS/rate limit, `/health`, `/ready`), `infrastructure/` (SQL, IAM/KMS templates), `backend/src/config`.
- **Implemented & tested:** error envelope and no internal leakage, request ids, rate limits (global + per-route), security headers, readiness aggregation, config validation.
- **Designed only:** secret retrieval from Secrets Manager, KMS key policy, S3 upload scanning, encryption settings, alarms, backups — see `AWS_ARCHITECTURE.md` and `SECURITY.md`.
