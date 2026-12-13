# Module 07 — Event Communication & Notifications

**Runs inside:** the modular monolith (`backend/`), not as a separate deployable.

Announcements, email and in-app notifications, preferences, live chat, Q&A, polls, reporting and moderation of messages.

## Layout

| File | Role |
| --- | --- |
| `routes.ts` / `schemas.ts` | Route specifications and request/response schemas. Source for OpenAPI. |
| `access.ts` | Event-level permissions (manager, registrant, assigned faculty) from the database. |
| `rooms-service.ts` | Announcements, chat, Q&A, polls (PostgreSQL). |
| `inbox-service.ts` | In-app inbox, notification preferences, per-organizer follow switches. |
| `worker.ts` | Outbox events → notifications; email sending with retries. |
| `ses-email-sender.ts` | `EmailSender` on Amazon SES (`SES_FROM_ADDRESS`). |
| `handlers.ts` | Operation id → service call. |
| `repository.ts`, `ports.ts` | Original port definitions (`EmailSender` is implemented; `RealtimeHub` awaits the WebSocket adapter). |

## Boundaries

- `EmailSender` (SES) and `RealtimeHub` are ports.
- Consumes domain events from events/organizers/ticketing; does not call them directly.
- Message reports are stored as `reports` (administration).

Depends on: `events`.

Owns tables: notifications, notification_deliveries, notification_preferences, event_announcements, chat_rooms, chat_messages, event_questions, polls. See `docs/database/DATABASE_DESIGN.md`.

## Status

Implemented: every route except `chatConnect` (WebSocket, 501). See docs/modules/MODULES.md, Module 07, for permissions, the notification policy and the planned WebSocket contract. Tests: `backend/tests/modules/notifications`.
