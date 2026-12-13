# Module 06 — Smart Gate Management & Attendance

**Package:** `@cep/gates` · **Runs inside:** the modular monolith (`apps/api`), not as a separate deployable.

Gates, capacity, ticket-type allocation, volunteer assignment, scanner devices, scan processing, conflicts, manual fallback, headcount, attendance export, certificates, scan audit.

## Layout

| File | Role |
| --- | --- |
| `src/routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `src/repository.ts` | Persistence interfaces (no implementation yet). |
| `src/service.ts` / `src/ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `packages/validation/src/` so the web app and scanner share them.

## Boundaries

- Three logical parts: gate management, device trust, scan processing. Scanner clients live in `apps/scanner`.
- Ticket validity comes only from `TicketVerifier` (ticketing).
- Scan processing is idempotent on client-generated `scanId`.

Depends on: `ticketing`.

Owns tables: gates, gate_ticket_types, gate_assignments, scanner_devices, device_enrollment_codes, scan_events, attendance_records, scan_conflicts, certificates. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `src/routes.ts` (HTTP 501 until a handler is registered in `apps/api/src/handlers`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
