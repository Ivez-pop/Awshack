# Module 01 — Authentication & Role Management

**Package:** `@cep/auth` · **Runs inside:** the modular monolith (`apps/api`), not as a separate deployable.

Registration, login, college email verification, password recovery, sessions, multi-role users, RBAC, profile.

## Layout

| File | Role |
| --- | --- |
| `src/routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `src/repository.ts` | Persistence interfaces (no implementation yet). |
| `src/service.ts` / `src/ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `packages/validation/src/` so the web app and scanner share them.

## Boundaries

- Identity provider port (Cognito planned) owns credentials and tokens; this module owns roles, profiles, suspension state.
- Event ownership checks are resolved via organizers/events membership, not here.

Depends on: no other module.

Owns tables: users, user_roles, student_profiles, faculty_profiles, user_sessions. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `src/routes.ts` (HTTP 501 until a handler is registered in `apps/api/src/handlers`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
