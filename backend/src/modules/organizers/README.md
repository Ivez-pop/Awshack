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

Implemented (DynamoDB single table, see `shared/aws/organizer-store.ts`; handlers in `handlers.ts`): create/list/get/update profile, logo upload (S3 presigned PUT, png/jpeg, max 2 MB, verified with HEAD before use), verification request, admin decision (`administration.listOrganizerVerifications` / `decideOrganizerVerification`), public upcoming/past events, follow/unfollow/preferences, follower list, follower stats, following list, my organizers.

Rules: profile edits are owner-only (admin is not on those routes); only `administration.decideOrganizerVerification` (admin) changes the badge; follower records never contain an email address.

Not implemented: publishing `organizer.followed` / `organizer.verified` (no event bus yet), per-follow notification fan-out (Module 07 reads the stored preferences), organizer members other than the owner.
