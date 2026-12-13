# Module 02 — Organizer Profiles & Social Networking

**Package:** `@cep/organizers` · **Runs inside:** the modular monolith (`apps/api`), not as a separate deployable.

Organizer (society) profiles, logos, verification requests, follow/unfollow, follower lists and stats, per-follow notification preferences.

## Layout

| File | Role |
| --- | --- |
| `src/routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `src/repository.ts` | Persistence interfaces (no implementation yet). |
| `src/service.ts` / `src/ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `packages/validation/src/` so the web app and scanner share them.

## Boundaries

- Admin decisions on verification live in `administration`; this module only records requests and applies the result.
- Publishes `organizer.followed` for `notifications`.

Depends on: `auth`.

Owns tables: organizers, organizer_members, organizer_verifications, organizer_followers. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `src/routes.ts` (HTTP 501 until a handler is registered in `apps/api/src/handlers`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
