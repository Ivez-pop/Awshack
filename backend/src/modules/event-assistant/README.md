# Module 08 — Event-Specific AI Assistant & Knowledge Base

**Runs inside:** the modular monolith (`backend/`), not as a separate deployable.

Per-event knowledge, FAQ management, RAG chatbot with citations, unknown-answer detection and forwarding, knowledge versioning and refresh.

## Layout

| File | Role |
| --- | --- |
| `routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `repository.ts` | Persistence interfaces (no implementation yet). |
| `service.ts` / `ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `schemas.ts`.

## Boundaries

- One shared model, per-event data. No per-event training.
- `KnowledgeStore` methods always take `eventId`; there is no cross-event query.
- `isIngestible` blocks unconfirmed poster data from the authoritative knowledge base.

Depends on: `events`.

Owns tables: event_knowledge_versions, event_knowledge_documents, event_knowledge_chunks, event_faqs, assistant_conversations, assistant_messages, unanswered_questions. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `routes.ts` (HTTP 501 until a handler is registered in `backend/src/modules/handlers.ts`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
