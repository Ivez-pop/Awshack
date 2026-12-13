# Module 03 — Event Management & Publishing

**Package:** `@cep/events` · **Runs inside:** the modular monolith (`apps/api`), not as a separate deployable.

Event CRUD, schedules, ticket types and eligibility, lifecycle and approval workflow, publishing/cancellation, participant CSV import, discovery.

## Layout

| File | Role |
| --- | --- |
| `src/routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `src/repository.ts` | Persistence interfaces (no implementation yet). |
| `src/service.ts` / `src/ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `packages/validation/src/` so the web app and scanner share them.

## Boundaries

- Owns the event lifecycle table (`EVENT_TRANSITIONS`).
- Never calls OCR/AI. Poster-derived data arrives only through `ConfirmedEventUpdater` after organizer confirmation.
- Publishes `event.published|updated|cancelled`.

Depends on: `organizers`.

Owns tables: events, event_schedules, ticket_types, event_posters (assets). See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `src/routes.ts` (HTTP 501 until a handler is registered in `apps/api/src/handlers`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
