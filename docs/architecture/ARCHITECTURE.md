# Architecture

## Goals and constraints

- One deployable backend (modular monolith) with strict internal module boundaries; no distributed services until a measured need appears.
- Frontend, scanner and backend share contracts (`packages/validation`), never server code.
- Unfinished functionality is explicit: specified routes return 501; adapters are interfaces only.
- External systems (identity, OCR, AI, email, KMS, storage) sit behind ports so modules are testable and replaceable.

## Components

```
 apps/web ─┐                       ┌─ services/auth ───────── IdentityProvider (port)
 apps/scanner ─ HTTPS /v1 ─ apps/api ─ services/organizers, events, poster-ai, ticketing, gates,
           ┘     (Fastify)      │    notifications, event-assistant, analytics, administration
                                └─ platform/ (module 11: errors, auth guard, rate limit, health)
                                         │
                                  PostgreSQL (one schema)         S3, KMS, SES, Textract, Bedrock (ports)
```

| Part | Responsibility | Must not |
| --- | --- | --- |
| `apps/web` | Role-based UI for students, organizers, volunteers, faculty, admins | Hold secrets; enforce security (UI gating is cosmetic) |
| `apps/scanner` | Gate device client: enrol, scan, verify signature offline, queue and sync | Mint tickets; trust its own result as final |
| `apps/api` | HTTP entry, middleware, module registry, adapters wiring | Contain business rules (those live in `services/*`) |
| `services/*` | Module logic behind interfaces: routes spec, service, repository, ports | Import another module's repository or tables |
| `packages/validation` | Zod request/response contracts, source of OpenAPI | Import server code |
| `packages/shared` | `AppError`, route spec types, `Db` port, QR token codec (WebCrypto only) | Import Node-only APIs (it runs in browsers) |
| `packages/config` | Environment schema; fail-fast | Hold secrets |

Dependency direction: `types` ← `validation` ← `shared` ← `services` ← `apps/api`. `apps/web` and `apps/scanner` use `types`, `validation`, `ui` (and `shared` in the scanner). `npm run check:cycles` enforces no cycles.

## Module boundaries

A module exposes: a `ModuleDefinition` (route specs), service/repository/port interfaces, and domain events. Other modules may depend only on those exports, never on tables. Cross-module needs use one of:

1. **Port call** (synchronous, same transaction not shared): e.g. `gates` → `TicketVerifier` (implemented by `ticketing`); `poster-ai` → `ConfirmedEventUpdater` (implemented by `events`).
2. **Domain event** via the outbox (asynchronous): e.g. `event.updated` → notifications fan-out, knowledge refresh.

Table ownership is listed in each `services/*/README.md` and in `DATABASE_DESIGN.md`. Analytics is the only module allowed read-only access across tables, through rollups/views.

## Request pipeline

`apps/api/src/platform/register-routes.ts` turns each `RouteSpec` into a Fastify route:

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
| Contracts in `packages/validation`, not per service | Web and scanner need the same schemas | — |
| Ed25519 signed QR tokens, verify with public keys | Scanners can verify offline without holding a secret | Browser support for Ed25519 WebCrypto is insufficient on target devices |
| Route specs as data, OpenAPI generated | One source of truth for routing, auth, validation, docs | — |
| Fastify + zod, no ORM | Few dependencies; SQL stays visible for concurrency-critical statements | Query volume makes a query builder worthwhile |
| `it.todo` for unbuilt behaviour | Green tests must mean verified behaviour | — |

## Known gaps

No identity adapter, outbox relay, WebSocket hub, migrations of seed data, observability wiring or deployment pipeline exists. See `IMPLEMENTATION_ROADMAP.md`.
