# Module 08 — Event-Specific AI Assistant & Knowledge Base

**Package:** `@cep/event-assistant` · **Runs inside:** the modular monolith (`apps/api`), not as a separate deployable.

Per-event knowledge, FAQ management, RAG chatbot with citations, unknown-answer detection and forwarding, knowledge versioning and refresh.

## Layout

| File | Role |
| --- | --- |
| `src/routes.ts` | Route specifications (controller contract): path, auth, ownership, request/response schemas. Source for OpenAPI. |
| `src/repository.ts` | Persistence interfaces (no implementation yet). |
| `src/service.ts` / `src/ports.ts` | Service and external-adapter interfaces. |
| `test/` | Tests for behaviour that already exists (contracts and pure logic). |

Request/response schemas live in `packages/validation/src/` so the web app and scanner share them.

## Boundaries

- One shared model, per-event data. No per-event training.
- `KnowledgeStore` methods always take `eventId`; there is no cross-event query.
- `isIngestible` blocks unconfirmed poster data from the authoritative knowledge base.

Depends on: `events`.

Owns tables: event_knowledge_versions, event_knowledge_documents, event_knowledge_chunks, event_faqs, assistant_conversations, assistant_messages, unanswered_questions. See `docs/database/DATABASE_DESIGN.md`.

## Status

Specified: all routes in `src/routes.ts` (HTTP 501 until a handler is registered in `apps/api/src/handlers`).
Implemented: only what has tests in `test/`. Everything else is not implemented.
