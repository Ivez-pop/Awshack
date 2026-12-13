# Module 10 — Administration & Moderation

**Package:** `@cep/administration` · **Runs inside:** the modular monolith (`apps/api`), not as a separate deployable.

Organizer verification, event approval/rejection, moderation, user suspension, reports and complaints, platform activity, audit log access.

## Layout

| File | Role |
| --- | --- |
| `src/routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `src/repository.ts` | Persistence interfaces (no implementation yet). |
| `src/service.ts` / `src/ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `packages/validation/src/` so the web app and scanner share them.

## Boundaries

- Decisions are applied through the owning module's interface (events, organizers, auth).
- `AuditLog` is append-only.

Depends on: no other module.

Owns tables: reports, audit_logs. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `src/routes.ts` (HTTP 501 until a handler is registered in `apps/api/src/handlers`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
