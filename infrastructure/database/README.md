# Database

PostgreSQL 15+. Design and rationale: [`docs/database/DATABASE_DESIGN.md`](../../docs/database/DATABASE_DESIGN.md).

- `migrations/0001_init.sql` — schema for all modules. Verified by `backend/tests/database` against an embedded PostgreSQL.
- `migrations/0002_vector.sql` — optional pgvector + row-level security for the event assistant. Not exercised by automated tests; the vector column/index part has never been run (no pgvector available when written). The RLS part was checked by hand on a real PostgreSQL.

Apply with `DATABASE_URL=... npm run db:migrate` (from `backend/`). Local server, run from the repository root:

```bash
docker compose -f infrastructure/docker-compose.yml up -d postgres
```

(`up` without a service name works too; `postgres` is the only service.)

**Project name and volume.** Compose names the project after the directory that holds the compose file. The file used to sit at the repository root, so the data volume was `<repo-folder>_pgdata`; it now lives in `infrastructure/`, so the volume is `infrastructure_pgdata`. A database created before the move is not picked up: the new container starts empty and you must re-run `npm run db:migrate`. The old volume is not deleted; to keep using it, start Compose with `-p <repo-folder>` (the old project name), or copy the data, or remove it with `docker volume rm <repo-folder>_pgdata` once it is no longer needed.
Migrations are forward-only; never edit an applied file, add a new one.
