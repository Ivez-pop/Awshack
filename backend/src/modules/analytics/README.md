# Module 09 — Dashboards & Analytics

**Runs inside:** the modular monolith (`backend/`), not as a separate deployable.

Role dashboards, registration/ticket/attendance/no-show/gate/conflict/engagement/assistant analytics, CSV reports.

## Layout

| File | Role |
| --- | --- |
| `routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `repository.ts` | Persistence interfaces (no implementation yet). |
| `service.ts` / `ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `schemas.ts`.

## Boundaries

- Read-only over other modules' data (rollups and read views).
- CSV output is formula-injection safe (`toCsv`).

Depends on: no other module.

Owns tables: analytics_events, analytics_event_daily, report_exports. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `routes.ts` (HTTP 501 until a handler is registered in `backend/src/modules/handlers.ts`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
