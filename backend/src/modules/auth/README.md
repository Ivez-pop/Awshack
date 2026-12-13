# Module 01 — Authentication & Role Management

**Runs inside:** the modular monolith (`backend/`), not as a separate deployable.

Registration, login, college email verification, password recovery, sessions, multi-role users, RBAC, profile.

## Layout

| File | Role |
| --- | --- |
| `routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `repository.ts` | Persistence interfaces (no implementation yet). |
| `service.ts` / `ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `schemas.ts`.

## Boundaries

- Identity provider port (Cognito planned) owns credentials and tokens; this module owns roles, profiles, suspension state.
- Event ownership checks are resolved via organizers/events membership, not here.

Depends on: no other module.

Owns tables: users, user_roles, student_profiles, faculty_profiles, user_sessions. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `routes.ts` (HTTP 501 until a handler is registered in `backend/src/modules/handlers.ts`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
