# Module 07 — Event Communication & Notifications

**Runs inside:** the modular monolith (`backend/`), not as a separate deployable.

Announcements, email and in-app notifications, preferences, live chat, Q&A, polls, reporting and moderation of messages.

## Layout

| File | Role |
| --- | --- |
| `routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `repository.ts` | Persistence interfaces (no implementation yet). |
| `service.ts` / `ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `schemas.ts`.

## Boundaries

- `EmailSender` (SES) and `RealtimeHub` are ports.
- Consumes domain events from events/organizers/ticketing; does not call them directly.
- Message reports are stored as `reports` (administration).

Depends on: `events`.

Owns tables: notifications, notification_deliveries, notification_preferences, event_announcements, chat_rooms, chat_messages, event_questions, polls. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `routes.ts` (HTTP 501 until a handler is registered in `backend/src/modules/handlers.ts`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
