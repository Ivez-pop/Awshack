# API specification

OpenAPI 3.1 documents are **generated** from route specifications (`backend/src/modules/*/routes.ts`, `backend/src/modules/platform/routes.ts`) by `npm run openapi`:

- `docs/api/openapi/openapi.json` — all modules
- `docs/api/openapi/NN-<module>.json` — one per module (01 … 11)

`backend/tests/contract/openapi.test.ts` fails when these files are stale, so documentation cannot drift from the routing table that serves traffic. Request/response schemas come from the zod contracts in each module's `schemas.ts`.

## Specified vs implemented

Every operation carries `x-implementation-status`:

| Value | Meaning |
| --- | --- |
| `implemented` | A handler is registered; behaviour is tested. Today: `platform.health`, `platform.ready` and the 14 gate-flow operations (`GATE_FLOW_OPERATION_IDS`). They are served only when the deployment supplies the AWS configuration; otherwise they answer 501. |
| `specified` | Contract exists, handler does not; the API answers `501 NOT_IMPLEMENTED` (documented as a response). |

Counts today: 11 modules, 135 operations, 16 implemented (2 platform + 14 serverless gate flow).

## Conventions

- Base path `/v1`; operational endpoints `/health` and `/ready` are unversioned.
- JSON only (CSV export excepted). Success: `{ "data": … }`; lists: `{ "data": [...], "page": { "nextCursor": string|null } }` with `limit` (1–100, default 25) and `cursor` query parameters.
- Errors: `{ "error": { "code", "message", "details"?, "requestId" } }`. Codes: `VALIDATION_FAILED` 400, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `CAPACITY_FULL` 409, `UNPROCESSABLE` 422, `RATE_LIMITED` 429, `INTERNAL` 500, `NOT_IMPLEMENTED` 501. `requestId` equals the `x-request-id` response header.
- Authentication: `Authorization: Bearer <token>`. Two schemes: `userBearer` (user session) and `deviceToken` (scanner device).
- Authorization per operation is stated in the operation description: `public`, `any signed-in user`, `scanner device credential`, or `roles: …`; `Ownership:` notes name the resource the caller must manage.
- Idempotency: scan submission is idempotent on `scanId`; registration accepts an `idempotencyKey` at the repository level (header mapping to be decided at implementation).
- Rate limits: global default plus stricter per-route limits (`x-rate-limit`) on credential, enrolment and assistant endpoints.
- Path parameters: names ending in `Id` are UUIDs; `role` and `metric` are enums.
- Dates are ISO-8601 with offset.

## Modules and operation counts

See `docs/modules/MODULES.md` for scope; the per-module files list every endpoint with request/response schemas and error responses.

## Not covered by the OpenAPI document

The WebSocket frame protocol of the live room (`GET /v1/events/{eventId}/chat/ws` documents only the upgrade). Frame types are described in `MODULES.md` (Module 07) and will need a separate AsyncAPI-style description when implemented.
