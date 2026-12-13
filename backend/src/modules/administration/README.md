# Module 10 — Administration & Moderation

**Runs inside:** the modular monolith (`backend/`), not as a separate deployable.

Organizer verification, event approval/rejection, moderation, user suspension, reports and complaints, platform activity, audit log access.

## Layout

| File | Role |
| --- | --- |
| `routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `repository.ts` | Persistence interfaces (no implementation yet). |
| `service.ts` / `ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `schemas.ts`.

## Boundaries

- Decisions are applied through the owning module's interface (events, organizers, auth).
- `AuditLog` is append-only.

Depends on: no other module.

Owns tables: reports, audit_logs. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `routes.ts` (HTTP 501 until a handler is registered in `backend/src/modules/handlers.ts`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
