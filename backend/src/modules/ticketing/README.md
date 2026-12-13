# Module 05 — Registration & Smart QR Ticketing

**Runs inside:** the modular monolith (`backend/`), not as a separate deployable.

Registration/cancellation, atomic capacity enforcement, waitlist, ticket issuance, signed QR tokens, revocation, ticket email, offline ticket data.

## Layout

| File | Role |
| --- | --- |
| `routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `repository.ts` | Persistence interfaces (no implementation yet). |
| `service.ts` / `ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `schemas.ts`.

## Boundaries

- Only module that reads/writes registrations and tickets.
- Signing key lives in KMS behind `TicketSigner`; token format is in `shared/ticket-token.ts` so scanners verify offline.
- Exposes ticket verification to scanners; `gates` consumes it via `TicketVerifier`.

Depends on: `events`.

Owns tables: registrations, waitlist_entries, tickets, ticket_signing_keys. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `routes.ts` (HTTP 501 until a handler is registered in `backend/src/modules/handlers.ts`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
