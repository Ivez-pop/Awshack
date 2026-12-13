-- Optional: vector search for the event assistant. Requires pgvector (Aurora PostgreSQL and RDS PostgreSQL support it).
-- Dimension 1024 matches the planned embedding model; change both here and in the embedder together.
CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE event_knowledge_chunks ADD COLUMN embedding vector(1024);
CREATE INDEX event_knowledge_chunks_embedding_idx ON event_knowledge_chunks USING hnsw (embedding vector_cosine_ops);

-- Defence in depth for event isolation: the API sets `SET LOCAL app.event_id = '<uuid>'` per assistant request,
-- and the policy then hides every other event's rows even if a query forgets its WHERE clause.
-- Applies to non-owner roles; the application role must not own these tables (see docs/security/SECURITY.md).
ALTER TABLE event_knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_knowledge_chunks    ENABLE ROW LEVEL SECURITY;
CREATE POLICY knowledge_documents_event_scope ON event_knowledge_documents
  USING (event_id = nullif(current_setting('app.event_id', true), '')::uuid);
CREATE POLICY knowledge_chunks_event_scope ON event_knowledge_chunks
  USING (event_id = nullif(current_setting('app.event_id', true), '')::uuid);
