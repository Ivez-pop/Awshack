# Module 04 — AI Poster Scanner & Automatic Event Creation

**Package:** `@cep/poster-ai` · **Runs inside:** the modular monolith (`apps/api`), not as a separate deployable.

Poster upload, OCR, structured extraction with confidence and source text, missing/conflicting info detection, review and confirmation, poster version comparison.

## Layout

| File | Role |
| --- | --- |
| `src/routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `src/repository.ts` | Persistence interfaces (no implementation yet). |
| `src/service.ts` / `src/ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `packages/validation/src/` so the web app and scanner share them.

## Boundaries

- `OcrEngine` (Textract), `FieldExtractor` (Bedrock) and `ConfirmedEventUpdater` (events) are separate ports.
- Model output is untrusted: `validateCandidates` drops fields whose source text is not in the OCR text.
- Nothing here is authoritative until confirmed; unconfirmed fields never reach the knowledge base.

Depends on: `events`.

Owns tables: poster_extractions, poster_extraction_fields, poster_extraction_issues. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `src/routes.ts` (HTTP 501 until a handler is registered in `apps/api/src/handlers`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
