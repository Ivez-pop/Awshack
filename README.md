# Campus Events Platform

Skeleton for a campus event management and intelligent entry platform: event publishing, poster-to-event extraction, QR ticketing, offline-capable gate scanning, live communication, per-event AI assistant, analytics and administration.

> **Status: architecture skeleton plus one working serverless flow.** The gate flow (create event and gates, import participants, issue and email QR tickets, scan once, live headcount, attendance CSV) is implemented on AWS Lambda + DynamoDB + Cognito + KMS + SES and tested against DynamoDB Local; see [`infrastructure/sam/README.md`](infrastructure/sam/README.md). It has **not been deployed**. Everything else is still specified only.
>
> The rest of this text describes the skeleton. Boundaries, contracts, database schema, security design and test scaffolding exist. Business logic does not. Every business endpoint is specified and answers `501 NOT_IMPLEMENTED`. See [what is and is not implemented](#what-is-implemented).

The product name is configurable (`PLATFORM_NAME`); the repository name is neutral.

## Modules

All eleven modules are part of the product architecture and are documented equally in [`docs/modules/MODULES.md`](docs/modules/MODULES.md).

| # | Module | Code |
| --- | --- | --- |
| 01 | Authentication & Role Management | `backend/src/modules/auth` |
| 02 | Organizer Profiles & Social Networking | `backend/src/modules/organizers` |
| 03 | Event Management & Publishing | `backend/src/modules/events` |
| 04 | AI Poster Scanner & Automatic Event Creation | `backend/src/modules/poster-ai` |
| 05 | Registration & Smart QR Ticketing | `backend/src/modules/ticketing` |
| 06 | Smart Gate Management & Attendance | `backend/src/modules/gates` |
| 07 | Event Communication & Notifications | `backend/src/modules/notifications` |
| 08 | Event-Specific AI Assistant & Knowledge Base | `backend/src/modules/event-assistant` |
| 09 | Dashboards & Analytics | `backend/src/modules/analytics` |
| 10 | Administration & Moderation | `backend/src/modules/administration` |
| 11 | Security, Infrastructure & Operations | `backend/src/middleware`, `infrastructure/` |

## Repository layout

```
backend/         Fastify modular monolith (TypeScript): src/, tests/, scripts/. See backend/README.md
gatepass/        npm workspace: web (organizer/attendee app), scanner (gate PWA), ui, integration
frontend/        reserved for the future UI; intentionally empty
docs/            architecture, modules, api (OpenAPI), database, security, development
infrastructure/  database (SQL migrations), aws (policy templates), sam (Lambda), deployment, docker-compose.yml (local PostgreSQL)
```

Inside `backend/src`: `config/`, `database/`, `middleware/`, `shared/`, and `modules/` (one folder per module, plus `platform` for module 11), with entry points `app.ts`, `server.ts`, `lambda.ts`.

## Quick start

```bash
cd backend
npm install
cp .env.example .env          # review values; contains no secrets
npm run verify                # repo checks, cycles, typecheck, tests
npm run dev                   # http://localhost:3000/health, restarts on file changes
```

Details: [`backend/README.md`](backend/README.md), [`docs/development/ENVIRONMENT_SETUP.md`](docs/development/ENVIRONMENT_SETUP.md), [`docs/development/DEVELOPMENT_GUIDE.md`](docs/development/DEVELOPMENT_GUIDE.md).

## Documentation

| Document | Purpose |
| --- | --- |
| [ARCHITECTURE](docs/architecture/ARCHITECTURE.md) | Boundaries, request pipeline, events, decisions |
| [MODULES](docs/modules/MODULES.md) | The 11 modules: scope, boundaries, data, status |
| [DATABASE_DESIGN](docs/database/DATABASE_DESIGN.md) | Schema, constraints, indexes, ownership, access control |
| [API_SPECIFICATION](docs/api/API_SPECIFICATION.md) | Conventions + generated OpenAPI in `docs/api/openapi/` |
| [AWS_ARCHITECTURE](docs/architecture/AWS_ARCHITECTURE.md) | Service choices, alternatives, responsibilities |
| [SECURITY](docs/security/SECURITY.md) | Permissions, ticket signing, devices, offline limits, isolation |
| [DEVELOPMENT_GUIDE](docs/development/DEVELOPMENT_GUIDE.md) | How to add a route/handler/module, testing rules |
| [IMPLEMENTATION_ROADMAP](docs/development/IMPLEMENTATION_ROADMAP.md) | Suggested build sequence (dependency-driven, not priority-driven) |
| [ENVIRONMENT_SETUP](docs/development/ENVIRONMENT_SETUP.md) | Tooling, environment variables, local database |

## What is implemented

Real and tested: configuration loading, the API request pipeline (auth guard, role check, validation, ownership hook, rate limiting, error envelope, security headers), `/health` and `/ready`, QR token sign/verify (Ed25519, WebCrypto), poster-extraction validation, event lifecycle table, knowledge-ingestion gate, CSV export escaping, the SQL schema and its invariants.

Serverless gate flow (14 operations, listed in `backend/src/modules/gates/gate-flow.ts`): DynamoDB single table, Cognito access-token verification (identity and roles come only from the verified token), ownership from the table, KMS-signed tickets, SES email, scanner-device endpoints. Specified only (HTTP 501): every other endpoint listed in OpenAPI. No identity-provider, OCR, AI, email, KMS or S3 adapter exists; interfaces for them are defined. Nothing has been deployed.

Unimplemented behaviour that tests will eventually cover is listed as `it.todo` in `backend/tests/pending/`.

The earlier web and scanner client code (React/Vite) was removed from the tree for the backend restructure; it remains in git history (commit `4fd815e`, `apps/web`, `apps/scanner`, `packages/ui`).
