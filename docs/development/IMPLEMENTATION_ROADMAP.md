# Implementation roadmap

All eleven modules are in scope for the product. This sequence is ordered by **technical dependency**, not by importance: later steps need earlier ones. Work on independent steps can proceed in parallel. No module is optional.

## Dependency graph

```
Step 1 foundation ─ Step 2 identity ─ Step 3 organizers+events ─┬─ Step 4 ticketing ─ Step 5 gates+scanner ─┐
                                                                ├─ Step 6 poster AI                          ├─ Step 9 analytics
                                                                ├─ Step 7 notifications+chat ─ Step 8 assistant ┘
Step 10 administration (starts with Step 3, finishes last)       Step 11 hardening/operations (continuous, completes last)
```

## Steps

1. **Foundation (Module 11).** IaC for networking, database, KMS, secrets, CloudWatch; CI running `npm run verify`; migration runner in deploy; `DbRoles` (migrator/rw/readonly); structured logging and alarms; real-Postgres integration test harness (`backend/tests/integration`) with concurrent connections.
2. **Identity (Module 01).** Cognito adapter for `IdentityProvider`; `AuthProvider` that loads roles and suspension per request; `OwnershipResolver` backed by `organizer_members`; session table use; auth audit entries. Unblocks every protected route.
3. **Organizers and events (Modules 02, 03).** Organizer CRUD, membership, follow; event CRUD with `EVENT_TRANSITIONS`, schedule, ticket types, discovery search, S3 upload URLs, participant CSV import, outbox writes.
4. **Ticketing (Module 05).** Atomic registration + waitlist (with concurrency tests), KMS `TicketSigner`, signing-key publication, ticket issuance, revocation, SES ticket email, offline snapshot endpoint.
5. **Gates and scanner (Module 06).** Gate/device management, enrolment, scan processing with row locking and idempotency, conflict detection, headcount, manual attendance, CSV export, certificates; scanner: camera, IndexedDB queue, service worker, sync, snapshot refresh. Offline-conflict integration tests.
6. **Poster AI (Module 04).** Textract and Bedrock adapters behind existing ports, async pipeline (S3 event → queue → worker), review/confirm flow, poster versioning and comparison, upload scanning.
7. **Notifications and live rooms (Module 07).** Outbox relay + EventBridge, preference-aware fan-out, SES delivery tracking, announcements, WebSocket hub decision and implementation, Q&A, polls, moderation hooks to administration.
8. **Event assistant (Module 08).** Knowledge builder from confirmed data, FAQ management, embedding + pgvector (`0002`), retrieval with isolation tests, answer generation with citations, unknown detection and forwarding, versioned refresh on `event.updated`.
9. **Analytics (Module 09).** Rollup jobs, role dashboards, metrics endpoint, async CSV exports to S3.
10. **Administration (Module 10).** Approval and verification queues (needed for events to be publishable, so start with Step 3), moderation, suspension, reports, audit viewer, activity summary.
11. **Hardening (Module 11).** WAF rules, shared rate-limit store, dependency/container scanning, threat-model review, backup restore drill, load tests for registration opening and gate rush, accessibility audit of web and scanner.

## Definition of done per module

Handlers registered for every specified route; OpenAPI shows `implemented`; tests replace the module's `it.todo` entries; migrations reviewed; security checklist items in `SECURITY.md` for that module are enforced (not just designed); docs updated.

## Decisions needed before or during implementation

Faculty visibility scope; WebSocket hub placement; Ed25519 availability in KMS for the target region; region and retention; IaC tool; malware-scanning tool; organizer self-signup vs admin-granted organizer role; certificate template and attendance threshold.
