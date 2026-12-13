# Module 06 — Smart Gate Management & Attendance

**Runs inside:** the modular monolith (`backend/`), not as a separate deployable.

Gates, capacity, ticket-type allocation, volunteer assignment, scanner devices, scan processing, conflicts, manual fallback, headcount, attendance export, certificates, scan audit.

## Layout

| File | Role |
| --- | --- |
| `routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `repository.ts` | Persistence interfaces (no implementation yet). |
| `service.ts` / `ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `schemas.ts`.

## Boundaries

- Three logical parts: gate management, device trust, scan processing. Scanner clients are a future frontend.
- Ticket validity comes only from `TicketVerifier` (ticketing).
- Scan processing is idempotent on client-generated `scanId`.

Depends on: `ticketing`.

Owns tables: gates, gate_ticket_types, gate_assignments, scanner_devices, device_enrollment_codes, scan_events, attendance_records, scan_conflicts, certificates. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `routes.ts` (HTTP 501 until a handler is registered in `backend/src/modules/handlers.ts`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
