# Development guide

## Commands

Run from `backend/`.

| Command | Purpose |
| --- | --- |
| `npm run verify` | Repo checks, circular-dependency check, typecheck (`tsc --noEmit`), all tests |
| `npm run typecheck` / `npm test` | Individually |
| `npm run openapi` | Regenerate `docs/api/openapi/*` after changing any route spec or contract schema |
| `npm run check:cycles` | madge circular import check |
| `npm run dev` | Local API on :3000 via Nodemon + tsx; restarts on changes under `src/` |
| `npm run build` / `npm start` | Bundle to `dist/server.js` / run it |
| `npm run db:migrate` | Apply SQL migrations (`DATABASE_URL`) |

## Layout rules

- `backend/` is one package. Imports are relative; `npm run check:cycles` rejects cycles.
- `backend/src/shared/types.ts`, `shared/validation.ts` and `shared/ticket-token.ts` stay free of Node-only APIs so a future client could reuse them.
- A module may import only the public exports of another module (`modules/<name>/index.ts`). Never import another module's repository or SQL.
- No `console.log` in server code: use `req.log` / the Fastify logger.

## Adding or changing an endpoint

1. Add/modify the request/response schemas in `backend/src/modules/<module>/schemas.ts`.
2. Add the route in `backend/src/modules/<module>/routes.ts` (`name`, `method`, `path` with `{param}`, `auth`, `ownership` if a resource is owned, `query`/`body`, `response`). Choose the narrowest `auth`.
3. `npm run openapi` and commit the generated files.
4. Implement the handler in `backend/src/modules/handlers.ts` and register it in `domainHandlers` under `'<module>.<name>'`. Until then the route returns 501.
5. Write tests first for the behaviour (see below). Replace the matching `it.todo` in `backend/tests/pending` if one exists.

## Adding a module

Create `backend/src/modules/<name>` with `routes.ts` (`defineModule`), `schemas.ts`, `repository.ts`, `service.ts`/`ports.ts`, `index.ts`, `README.md`, and tests in `backend/tests/modules/<name>`; add it to `backend/src/modules/index.ts`; add a section to `docs/modules/MODULES.md`; add tables to a new migration.

## Implementing handlers: patterns that matter

- **Transactions:** repositories take a `Db`; use `db.transaction` for multi-statement invariants. Capacity claim, cancel+promote and scan recording each run in one transaction (see `DATABASE_DESIGN.md`).
- **Errors:** throw `AppError(code, message, details?)`; never return error shapes by hand.
- **Authorization:** role in `RouteSpec.auth`, ownership via `ownership`; do not re-implement checks in handlers, but do check state transitions (e.g. `EVENT_TRANSITIONS`).
- **Events:** write to `outbox_events` in the same transaction as the change.
- **Logging:** never log tokens, QR payloads, passwords or full request bodies.

## Testing

| Kind | Where | Notes |
| --- | --- | --- |
| Unit (pure logic) | `backend/tests/shared`, `backend/tests/config`, `backend/tests/modules/*` | Token codec, extraction validation, lifecycle, CSV, config |
| API pipeline / authn / authz / rate limit | `backend/tests/api` | `app.inject`, header-based test `AuthProvider` |
| Contracts | `backend/tests/contract` | Route table rules; OpenAPI in sync |
| Database invariants | `backend/tests/database` | Real migration on embedded PostgreSQL (PGlite): capacity claim, idempotent scans, isolation FKs, audit log |
| Not yet implemented | `backend/tests/pending` | `it.todo` only. Never add a test that passes without asserting behaviour |

Rules: fabricated data only; no mocks of the thing under test; when a DB invariant matters, test it against SQL, not a mock. Concurrency tests need real PostgreSQL with multiple connections (PGlite is single-connection): add them under `backend/tests/integration` using `docker compose -f infrastructure/docker-compose.yml up -d postgres`.

## Serverless gate flow

Handlers live in `backend/src/modules/gates/gate-flow.ts` and are only wired by `backend/src/compose.ts` when the AWS settings exist. `GATE_FLOW_OPERATION_IDS` lists them and drives OpenAPI's `implemented` flags (a test checks it matches the handler map). Adapters: `backend/src/shared/aws/` (store, Cognito auth, ownership, participants CSV) and `backend/src/modules/ticketing/` (KMS signer, SES mailer, MIME builder). Run the Lambda bundle: `npm run build:lambda`.
