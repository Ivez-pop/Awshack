# Module 02 — Organizer Profiles & Social Networking

**Runs inside:** the modular monolith (`backend/`), not as a separate deployable.

Organizer (society) profiles, logos, verification requests, follow/unfollow, follower lists and stats, per-follow notification preferences.

## Layout

| File | Role |
| --- | --- |
| `routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `repository.ts` | Persistence interfaces (no implementation yet). |
| `service.ts` / `ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `schemas.ts`.

## Boundaries

- Admin decisions on verification live in `administration`; this module only records requests and applies the result.
- Publishes `organizer.followed` for `notifications`.

Depends on: `auth`.

Owns tables: organizers, organizer_members, organizer_verifications, organizer_followers. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `routes.ts` (HTTP 501 until a handler is registered in `backend/src/modules/handlers.ts`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
