# Module 07 — Event Communication & Notifications

**Package:** `@cep/notifications` · **Runs inside:** the modular monolith (`apps/api`), not as a separate deployable.

Announcements, email and in-app notifications, preferences, live chat, Q&A, polls, reporting and moderation of messages.

## Layout

| File | Role |
| --- | --- |
| `src/routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `src/repository.ts` | Persistence interfaces (no implementation yet). |
| `src/service.ts` / `src/ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `packages/validation/src/` so the web app and scanner share them.

## Boundaries

- `EmailSender` (SES) and `RealtimeHub` are ports.
- Consumes domain events from events/organizers/ticketing; does not call them directly.
- Message reports are stored as `reports` (administration).

Depends on: `events`.

Owns tables: notifications, notification_deliveries, notification_preferences, event_announcements, chat_rooms, chat_messages, event_questions, polls. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `src/routes.ts` (HTTP 501 until a handler is registered in `apps/api/src/handlers`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
