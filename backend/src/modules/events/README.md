# Module 03 — Event Management & Publishing

**Runs inside:** the modular monolith (`backend/`), not as a separate deployable.

Event CRUD, schedules, ticket types and eligibility, lifecycle and approval workflow, publishing/cancellation, participant CSV import, discovery.

## Layout

| File | Role |
| --- | --- |
| `routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `repository.ts` | Persistence interfaces (no implementation yet). |
| `service.ts` / `ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `schemas.ts`.

## Boundaries

- Owns the event lifecycle table (`EVENT_TRANSITIONS`).
- Never calls OCR/AI. Poster-derived data arrives only through `ConfirmedEventUpdater` after organizer confirmation.
- Publishes `event.published|updated|cancelled`.

Depends on: `organizers`.

Owns tables: events, event_schedules, ticket_types, event_posters (assets). See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `routes.ts` (HTTP 501 until a handler is registered in `backend/src/modules/handlers.ts`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
