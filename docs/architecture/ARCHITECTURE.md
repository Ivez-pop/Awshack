# Architecture

## Goals and constraints

- One deployable backend (modular monolith) with strict internal module boundaries; no distributed services until a measured need appears.
- Any future frontend or scanner client consumes the HTTP API and the generated OpenAPI documents, never server code. `frontend/` is reserved and empty.
- Unfinished functionality is explicit: specified routes return 501; adapters are interfaces only.
- External systems (identity, OCR, AI, email, KMS, storage) sit behind ports so modules are testable and replaceable.

## Components

```
 clients ─ HTTPS /v1 ─ backend ┌─ modules/auth ───────── IdentityProvider (port)
 (future)     (Fastify)       ├─ modules/organizers, events, poster-ai, ticketing, gates,
                              │    notifications, event-assistant, analytics, administration
                              └─ modules/platform + middleware/ (module 11: errors, auth guard, rate limit, health)
                                         │
                                  PostgreSQL (one schema)         S3, KMS, SES, Textract, Bedrock (ports)
```

| Part | Responsibility | Must not |
| --- | --- | --- |
| `backend/src/app.ts`, `server.ts`, `lambda.ts`, `compose.ts` | App factory, local server entry, Lambda entry, adapter wiring | Contain business rules (those live in `modules/*`) |
| `backend/src/middleware` | Auth guard types, error envelope, route-spec request pipeline | Contain business rules |
| `backend/src/modules/*` | Module logic behind interfaces: `routes.ts` (route specs), `schemas.ts` (zod contracts, source of OpenAPI), service, repository, ports | Import another module's repository or tables |
| `backend/src/shared` | `AppError`, route spec types, shared types and zod primitives, QR token codec, AWS adapters | Import module code |
| `backend/src/database` | `Db` port and the `pg` implementation | Hold SQL for a specific module |
| `gatepass/` | npm workspace: `web`, `scanner`, `ui`, `integration`; consumes the HTTP API only | Import backend server code (only shared schemas) |
| `frontend/` | Reserved for the future UI (currently empty) | — |
| `backend/src/config` | Environment schema; fail-fast | Hold secrets |

Dependency direction: `shared`, `config`, `database` ← `modules/*` ← `middleware`, `app.ts` ← `server.ts`, `lambda.ts`. `npm run check:cycles` (in `backend/`) enforces no cycles.

## Module boundaries

A module exposes: a `ModuleDefinition` (route specs), service/repository/port interfaces, and domain events. Other modules may depend only on those exports, never on tables. Cross-module needs use one of:

1. **Port call** (synchronous, same transaction not shared): e.g. `gates` → `TicketVerifier` (implemented by `ticketing`); `poster-ai` → `ConfirmedEventUpdater` (implemented by `events`).
2. **Domain event** via the outbox (asynchronous): e.g. `event.updated` → notifications fan-out, knowledge refresh.

Table ownership is listed in each `backend/src/modules/*/README.md` and in `DATABASE_DESIGN.md`. Analytics is the only module allowed read-only access across tables, through rollups/views.

## Request pipeline

`backend/src/middleware/register-routes.ts` turns each `RouteSpec` into a Fastify route:

1. Rate limit (global; stricter per route where declared).
2. Authenticate (`AuthProvider` → `Principal`: user with roles, or scanner device).
3. Role check from `RouteSpec.auth`.
4. Validate path params, query, body (zod). Failures → 400 with field paths.
5. Ownership check (`OwnershipResolver`) when `RouteSpec.ownership` is set; admins exempt only where the route lists `admin`.
6. Handler lookup by `operationId`; none registered → `501 NOT_IMPLEMENTED`.
7. Envelope: `{ data }` or `{ data, page: { nextCursor } }`; errors `{ error: { code, message, details?, requestId } }`.

The order is deliberate: unauthenticated callers learn nothing about validation rules, and unimplemented endpoints cannot be probed for ownership.

## Eventing

Business changes write rows to `outbox_events` in the same transaction. A relay (not implemented) publishes them to EventBridge. Consumers must be idempotent. Planned events: `event.published|updated|cancelled`, `registration.confirmed|waitlisted|cancelled`, `ticket.issued|revoked`, `organizer.followed`, `knowledge.refresh_requested`.

## Real-time

Live rooms (Module 07) use WebSocket frames (`message`, `question`, `poll`, `moderation`) fanned out by a `RealtimeHub` port. REST endpoints exist as a fallback and for history. Hub implementation is an open decision (in-process on the API container vs API Gateway WebSocket); see AWS architecture.

## Key decisions

| Decision | Reason | Revisit when |
| --- | --- | --- |
| Modular monolith | One team, strong transactional needs (capacity, scans), simple ops | A module needs independent scaling (likely `poster-ai` workers first) |
| PostgreSQL, not DynamoDB | Atomic capacity updates, composite FKs for isolation, relational analytics | Write volume exceeds a single primary |
| Contracts in each module's `schemas.ts` | OpenAPI is generated from them; clients consume the generated documents | — |
| Ed25519 signed QR tokens, verify with public keys | Scanners can verify offline without holding a secret | Browser support for Ed25519 WebCrypto is insufficient on target devices |
| Route specs as data, OpenAPI generated | One source of truth for routing, auth, validation, docs | — |
| Fastify + zod, no ORM | Few dependencies; SQL stays visible for concurrency-critical statements | Query volume makes a query builder worthwhile |
| `it.todo` for unbuilt behaviour | Green tests must mean verified behaviour | — |

## Known gaps

No identity adapter, outbox relay, WebSocket hub, migrations of seed data, observability wiring or deployment pipeline exists. See `IMPLEMENTATION_ROADMAP.md`.
