import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Executes the real migration against an embedded PostgreSQL and checks the invariants the application relies on.
const migration = readFileSync(join(import.meta.dirname, '../../../infrastructure/database/migrations/0001_init.sql'), 'utf8');

let db: PGlite;
const id = async (sql: string, params: unknown[] = []) => ((await db.query<{ id: string }>(sql, params)).rows[0]!.id);

// Fabricated fixtures only.
async function seed() {
  const org = await id(`INSERT INTO users (email, display_name) VALUES ('org@example.edu','Org Admin') RETURNING id`);
  const organizer = await id(`INSERT INTO organizers (slug, name) VALUES ('robotics-club','Robotics Club') RETURNING id`);
  const event = await id(`INSERT INTO events (organizer_id, created_by, title, category) VALUES ($1,$2,'Demo Day','tech') RETURNING id`, [organizer, org]);
  const event2 = await id(`INSERT INTO events (organizer_id, created_by, title, category) VALUES ($1,$2,'Other Event','tech') RETURNING id`, [organizer, org]);
  const tt = await id(`INSERT INTO ticket_types (event_id, name, capacity) VALUES ($1,'General',2) RETURNING id`, [event]);
  const tt2 = await id(`INSERT INTO ticket_types (event_id, name, capacity) VALUES ($1,'General',5) RETURNING id`, [event2]);
  const users: string[] = [];
  for (let i = 0; i < 4; i++) users.push(await id(`INSERT INTO users (email, display_name) VALUES ($1,$2) RETURNING id`, [`s${i}@example.edu`, `Student ${i}`]));
  return { org, organizer, event, event2, tt, tt2, users };
}

describe('database schema', () => {
  let s: Awaited<ReturnType<typeof seed>>;
  beforeAll(async () => {
    db = new PGlite({ extensions: { citext } });
    await db.exec(migration);
    s = await seed();
  });
  afterAll(() => db.close());

  describe('capacity enforcement', () => {
    const claim = (tt: string) => db.query(`UPDATE ticket_types SET registered_count = registered_count + 1 WHERE id = $1 AND registered_count < capacity RETURNING id`, [tt]);

    it('conditional UPDATE claims exactly `capacity` seats, then returns zero rows', async () => {
      const results = [];
      for (let i = 0; i < 4; i++) results.push((await claim(s.tt)).rows.length);
      expect(results).toEqual([1, 1, 0, 0]);
    });
    it('CHECK constraint blocks an unconditional over-booking write', async () => {
      await expect(db.query(`UPDATE ticket_types SET registered_count = registered_count + 1 WHERE id = $1`, [s.tt])).rejects.toThrow(/check/i);
    });
  });

  describe('registrations', () => {
    it('allows one live registration per user per event but keeps history after cancellation', async () => {
      const ins = (status: string) => db.query(`INSERT INTO registrations (event_id, ticket_type_id, user_id, status) VALUES ($1,$2,$3,$4)`, [s.event, s.tt, s.users[0], status]);
      await ins('confirmed');
      await expect(ins('waitlisted')).rejects.toThrow(/unique/i);
      await db.query(`UPDATE registrations SET status='cancelled', cancelled_at=now() WHERE user_id=$1`, [s.users[0]]);
      await ins('confirmed');
    });
    it('rejects a ticket type that belongs to a different event', async () => {
      await expect(
        db.query(`INSERT INTO registrations (event_id, ticket_type_id, user_id, status) VALUES ($1,$2,$3,'confirmed')`, [s.event, s.tt2, s.users[1]]),
      ).rejects.toThrow(/foreign key/i);
    });
  });

  describe('idempotent scan processing', () => {
    it('a repeated scan_id can never create a second row', async () => {
      const gate = await id(`INSERT INTO gates (event_id, name) VALUES ($1,'Main') RETURNING id`, [s.event]);
      const scanId = '3f1c2b4e-7f0a-4a52-9d57-6a0a9f1e2c11';
      const insert = () => db.query(
        `INSERT INTO scan_events (scan_id, event_id, gate_id, direction, method, result, scanned_at)
         VALUES ($1,$2,$3,'entry','qr_offline','accepted', now()) ON CONFLICT (scan_id) DO NOTHING RETURNING id`, [scanId, s.event, gate]);
      expect((await insert()).rows).toHaveLength(1);
      expect((await insert()).rows).toHaveLength(0);
      expect((await db.query(`SELECT count(*)::int AS n FROM scan_events WHERE scan_id=$1`, [scanId])).rows[0]).toEqual({ n: 1 });
    });
    it('a gate cannot be used for another event', async () => {
      const gate = await id(`INSERT INTO gates (event_id, name) VALUES ($1,'Side') RETURNING id`, [s.event]);
      await expect(db.query(
        `INSERT INTO scan_events (scan_id, event_id, gate_id, direction, method, result, scanned_at) VALUES (gen_random_uuid(),$1,$2,'entry','qr_online','accepted',now())`,
        [s.event2, gate],
      )).rejects.toThrow(/foreign key/i);
    });
  });

  describe('follows and ticket identity', () => {
    it('prevents duplicate follows', async () => {
      const f = () => db.query(`INSERT INTO organizer_followers (organizer_id, user_id) VALUES ($1,$2)`, [s.organizer, s.users[2]]);
      await f();
      await expect(f()).rejects.toThrow(/unique|duplicate/i);
    });
    it('rejects waitlisted-and-cancelled style garbage statuses', async () => {
      await expect(db.query(`UPDATE registrations SET status='maybe' WHERE user_id=$1`, [s.users[0]])).rejects.toThrow(/check/i);
    });
  });

  describe('event-specific knowledge isolation', () => {
    async function version(event: string) {
      return id(`INSERT INTO event_knowledge_versions (event_id, version, status) VALUES ($1,1,'active') RETURNING id`, [event]);
    }
    it('rejects a document whose version belongs to another event', async () => {
      const v2 = await version(s.event2);
      await expect(db.query(
        `INSERT INTO event_knowledge_documents (event_id, version_id, source_kind, source_id, title, content, content_sha256) VALUES ($1,$2,'faq',gen_random_uuid(),'t','c','\\x00')`,
        [s.event, v2],
      )).rejects.toThrow(/foreign key/i);
    });
    it('rejects a chunk that points at another event\'s document', async () => {
      const v1 = await version(s.event);
      const doc = await id(
        `INSERT INTO event_knowledge_documents (event_id, version_id, source_kind, source_id, title, content, content_sha256) VALUES ($1,$2,'faq',gen_random_uuid(),'t','c','\\x00') RETURNING id`,
        [s.event, v1],
      );
      await expect(db.query(`INSERT INTO event_knowledge_chunks (event_id, document_id, chunk_index, content) VALUES ($1,$2,0,'x')`, [s.event2, doc])).rejects.toThrow(/foreign key/i);
    });
    it('cannot store raw poster extractions as knowledge', async () => {
      const v = (await db.query<{ id: string }>(`SELECT id FROM event_knowledge_versions WHERE event_id=$1`, [s.event])).rows[0]!.id;
      await expect(db.query(
        `INSERT INTO event_knowledge_documents (event_id, version_id, source_kind, source_id, title, content, content_sha256) VALUES ($1,$2,'poster_extraction',gen_random_uuid(),'t','c','\\x00')`,
        [s.event, v],
      )).rejects.toThrow(/check/i);
    });
    it('allows only one active knowledge version per event', async () => {
      await expect(db.query(`INSERT INTO event_knowledge_versions (event_id, version, status) VALUES ($1,2,'active')`, [s.event])).rejects.toThrow(/unique/i);
    });
  });

  describe('audit log', () => {
    it('is append-only', async () => {
      await db.query(`INSERT INTO audit_logs (category, action) VALUES ('admin','user.suspended')`);
      await expect(db.query(`UPDATE audit_logs SET action='x'`)).rejects.toThrow(/append-only/);
      await expect(db.query(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only/);
      await expect(db.query(`TRUNCATE audit_logs`)).rejects.toThrow(/append-only/);
    });
  });
});
