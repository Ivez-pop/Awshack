# Development guide

## Commands

| Command | Purpose |
| --- | --- |
| `npm run verify` | Repo checks, circular-dependency check, typecheck (server + web + scanner), all tests |
| `npm run typecheck` / `npm test` | Individually |
| `npm run openapi` | Regenerate `docs/api/openapi/*` after changing any route spec or contract schema |
| `npm run check:cycles` | madge circular import check |
| `npm run dev:api` / `dev:web` / `dev:scanner` | Local servers (3000 / 5173 / 5174) |
| `npm run build` | Bundle api, build web and scanner |
| `npm run db:migrate` | Apply SQL migrations (`DATABASE_URL`) |

## Layout rules

- Workspaces are internal packages: `exports` point at TypeScript source; no build step between packages. Each package declares the `@cep/*` packages it imports (`scripts/verify-repo.ts` checks).
- `packages/types`, `validation`, `shared`, `ui` must stay browser-safe: the web and scanner tsconfigs typecheck them without Node types.
- A module may import only the public exports of another module (`src/index.ts`). Never import another module's repository or SQL.
- No `console.log` in server code: use `req.log` / the Fastify logger.

## Adding or changing an endpoint

1. Add/modify the request/response schemas in `packages/validation/src/<module>.ts`.
2. Add the route in `services/<module>/src/routes.ts` (`name`, `method`, `path` with `{param}`, `auth`, `ownership` if a resource is owned, `query`/`body`, `response`). Choose the narrowest `auth`.
3. `npm run openapi` and commit the generated files.
4. Implement the handler in `apps/api/src/handlers/` and register it in `domainHandlers` under `'<module>.<name>'`. Until then the route returns 501.
5. Write tests first for the behaviour (see below). Replace the matching `it.todo` in `tests/pending` if one exists.

## Adding a module

Create `services/<name>` with `package.json` (copy a sibling), `src/routes.ts` (`defineModule`), `repository.ts`, `service.ts`/`ports.ts`, `index.ts`, `README.md`, `test/`; add it to `apps/api/package.json` and `apps/api/src/modules.ts`; add a section to `docs/modules/MODULES.md`; add tables to a new migration.

## Implementing handlers: patterns that matter

- **Transactions:** repositories take a `Db`; use `db.transaction` for multi-statement invariants. Capacity claim, cancel+promote and scan recording each run in one transaction (see `DATABASE_DESIGN.md`).
- **Errors:** throw `AppError(code, message, details?)`; never return error shapes by hand.
- **Authorization:** role in `RouteSpec.auth`, ownership via `ownership`; do not re-implement checks in handlers, but do check state transitions (e.g. `EVENT_TRANSITIONS`).
- **Events:** write to `outbox_events` in the same transaction as the change.
- **Logging:** never log tokens, QR payloads, passwords or full request bodies.

## Testing

| Kind | Where | Notes |
| --- | --- | --- |
| Unit (pure logic) | `packages/*/test`, `services/*/test` | Token codec, extraction validation, lifecycle, CSV, config |
| API pipeline / authn / authz / rate limit | `apps/api/test` | `app.inject`, header-based test `AuthProvider` |
| Contracts | `tests/contract` | Route table rules; OpenAPI in sync |
| Database invariants | `tests/database` | Real migration on embedded PostgreSQL (PGlite): capacity claim, idempotent scans, isolation FKs, audit log |
| Frontend | `apps/web/test`, `apps/scanner/test` | Route protection, API client, form validation, offline verification |
| Not yet implemented | `tests/pending` | `it.todo` only. Never add a test that passes without asserting behaviour |

Rules: fabricated data only; no mocks of the thing under test; when a DB invariant matters, test it against SQL, not a mock. Concurrency tests need real PostgreSQL with multiple connections (PGlite is single-connection): add them under `tests/integration` using `docker compose up -d postgres`.

## Frontend conventions

Routes, access rules and navigation come from one table (`apps/web/src/routes.tsx`). `ProtectedRoute` is cosmetic; the API decides. Pages whose backend is not built use `PlannedPage`/`PlannedBanner`. Forms validate with the same zod schema as the API (`useForm`). Data pages use `useAsync` and render loading, error (with retry, 501 labelled "Not implemented yet") and empty states. The dev-only role switcher fakes a client session and never reaches the API.

## Serverless gate flow

Handlers live in `apps/api/src/handlers/gate-flow.ts` and are only wired by `apps/api/src/compose.ts` when the AWS settings exist. `GATE_FLOW_OPERATION_IDS` lists them and drives OpenAPI's `implemented` flags (a test checks it matches the handler map). Adapters: `apps/api/src/aws/` (store, Cognito auth, ownership, KMS signer, SES mailer). Scanner logic: `apps/scanner/src/lib/` (`engine.ts` decides online/offline, `queue.ts` IndexedDB). Run the Lambda bundle: `npm run build:lambda -w @cep/api`.
