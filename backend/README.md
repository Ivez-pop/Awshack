# Backend

Fastify + TypeScript modular monolith for the Campus Events Platform. Node.js 22+ (`.nvmrc`).

## Run locally

```bash
cd backend
npm install
cp .env.example .env     # set COLLEGE_EMAIL_DOMAINS at minimum; no secrets belong here
npm run dev              # http://localhost:3000/health
```

`npm run dev` runs [Nodemon](nodemon.json), which executes `tsx --env-file-if-exists=.env src/server.ts` and restarts whenever a `.ts` or `.json` file under `src/` (or `.env`) changes. It ignores `node_modules`, `dist`, `dist-lambda`, `coverage`, logs, tests and scripts, so build output never triggers a restart. Type `rs` + Enter to restart by hand.

Startup failures print one line and exit with code 1, e.g. `Failed to start server: Invalid configuration: ...` or `EADDRINUSE: ...`.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dev server with auto-restart |
| `npm run build` | Bundle to `dist/server.js` (esbuild) |
| `npm start` | `node dist/server.js` (environment must come from the shell) |
| `npm run build:lambda` | Lambda bundle `dist-lambda/index.mjs` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest |
| `npm run openapi` | Regenerate `../docs/api/openapi/*` |
| `npm run db:migrate` | Apply `../infrastructure/database/migrations` (needs `DATABASE_URL`) |
| `npm run check:cycles` | Circular import check |
| `npm run verify` | Repo checks, cycles, typecheck, tests |

## Layout

```
src/
  config/        environment schema (fails fast)
  database/      Db port and pg implementation
  middleware/    auth types, error envelope, route-spec request pipeline
  shared/        errors, route-spec types, shared types and zod primitives, ticket token, aws/ adapters
  modules/       auth, organizers, events, poster-ai, ticketing, gates, notifications,
                 event-assistant, analytics, administration, platform
                 each: routes.ts, schemas.ts, repository.ts, service.ts / ports.ts, index.ts, README.md
  app.ts         Fastify app factory
  server.ts      local server entry
  lambda.ts      AWS Lambda entry
tests/           api, config, contract, database, modules, pending, shared
scripts/         generate-openapi, migrate, verify-repo
```

More: [`../docs/development/DEVELOPMENT_GUIDE.md`](../docs/development/DEVELOPMENT_GUIDE.md), [`../docs/development/ENVIRONMENT_SETUP.md`](../docs/development/ENVIRONMENT_SETUP.md).
