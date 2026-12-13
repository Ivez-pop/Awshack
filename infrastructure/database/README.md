# Database

PostgreSQL 15+. Design and rationale: [`docs/database/DATABASE_DESIGN.md`](../../docs/database/DATABASE_DESIGN.md).

- `migrations/0001_init.sql` — schema for all modules. Verified by `tests/database` against an embedded PostgreSQL.
- `migrations/0002_vector.sql` — optional pgvector + row-level security for the event assistant. Not exercised by automated tests; the vector column/index part has never been run (no pgvector available when written). The RLS part was checked by hand on a real PostgreSQL.

Apply with `DATABASE_URL=... npm run db:migrate`. Local server: `docker compose up -d postgres`.
Migrations are forward-only; never edit an applied file, add a new one.
