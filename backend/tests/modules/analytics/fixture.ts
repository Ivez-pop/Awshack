import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import type { Db } from '../../../src/database/types';

const dir = join(import.meta.dirname, '../../../../infrastructure/database/migrations');
// 0002 needs pgvector, which the embedded database does not ship; analytics and communication do not touch it.
const migrations = ['0001_init.sql', '0003_analytics.sql', '0004_communication.sql'].map((f) => readFileSync(join(dir, f), 'utf8'));

export const NOW = new Date('2026-06-15T12:00:00Z');
const at = (iso: string) => new Date(iso);

// Real transactions (BEGIN/COMMIT, rollback on throw); a nested call joins the open transaction, as database/pg.ts does.
const port = (pg: { query: PGlite['query'] } & Partial<Pick<PGlite, 'transaction'>>): Db => {
  const db: Db = {
    query: async <T>(sql: string, params: readonly unknown[] = []) => {
      const r = await pg.query<T>(sql, params as unknown[]);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
    transaction: (fn) => (pg.transaction ? pg.transaction((tx) => fn(port(tx))) : fn(db)),
  };
  return db;
};

/**
 * Fabricated campus. Event E1 is completed and has every attendance case; E2 is upcoming; E3 is cancelled; E4 belongs to another organizer.
 *
 *  E1 confirmed: s1 attended (QR, G1) | s2 attended (offline QR, G2) | s3 NO-SHOW | s4 revoked ticket (not a no-show) | s7 attended (manual correction, G2)
 *     other: s5 cancelled registration, s6 waitlisted
 */
export async function createFixture() {
  const pg = await PGlite.create({ extensions: { citext } });
  for (const m of migrations) await pg.exec(m);
  const db = port(pg);
  const one = async (sql: string, params: unknown[] = []) => (await pg.query<{ id: string }>(sql, params)).rows[0]!.id;

  const user = (name: string, sub: string, extra = '') => one(
    `INSERT INTO users (email, display_name, external_subject${extra ? ', status' : ''}) VALUES ($1, $2, $3${extra ? ', $4' : ''}) RETURNING id`,
    [`${sub}@example.edu`, name, sub, ...(extra ? [extra] : [])]);
  const role = (u: string, r: string) => pg.query('INSERT INTO user_roles (user_id, role) VALUES ($1, $2)', [u, r]);

  const u = {
    admin: await user('Ada Admin', 'sub-admin'), org1: await user('Olu Organizer', 'sub-org1'), org2: await user('Omar Other', 'sub-org2'),
    fac: await user('Fay Faculty', 'sub-fac'), s1: await user('Student One', 'sub-s1'), s2: await user('Student Two', 'sub-s2'),
    s3: await user('=Student Three', 'sub-s3'), s4: await user('Student Four', 'sub-s4'), s5: await user('Student Five', 'sub-s5'),
    s6: await user('Student Six', 'sub-s6'), s7: await user('Student Seven', 'sub-s7'), suspended: await user('Sam Suspended', 'sub-susp', 'suspended'),
  };
  await role(u.admin, 'admin'); await role(u.org1, 'organizer'); await role(u.org2, 'organizer'); await role(u.fac, 'faculty');
  for (const s of ['s1', 's2', 's3', 's4', 's5', 's6', 's7'] as const) await role(u[s], 'student');
  await pg.query(`INSERT INTO student_profiles (user_id, enrollment_no) VALUES ($1, 'EN-001'), ($2, 'EN-002')`, [u.s1, u.s2]);

  const org1 = await one(`INSERT INTO organizers (slug, name, verification_status) VALUES ('robotics-club', 'Robotics Club', 'verified') RETURNING id`);
  const org2 = await one(`INSERT INTO organizers (slug, name) VALUES ('drama-club', 'Drama Club') RETURNING id`);
  await pg.query(`INSERT INTO organizer_members (organizer_id, user_id, member_role) VALUES ($1, $2, 'owner'), ($3, $4, 'owner')`, [org1, u.org1, org2, u.org2]);

  const event = (organizer: string, by: string, title: string, status: string, starts: string, ends: string) => one(
    `INSERT INTO events (organizer_id, created_by, title, category, status, starts_at, ends_at) VALUES ($1, $2, $3, 'tech', $4, $5, $6) RETURNING id`,
    [organizer, by, title, status, at(starts), at(ends)]);
  const e = {
    e1: await event(org1, u.org1, 'Demo Day', 'completed', '2026-06-10T09:00:00Z', '2026-06-10T17:00:00Z'),
    e2: await event(org1, u.org1, 'Future Fair', 'published', '2026-06-20T09:00:00Z', '2026-06-20T17:00:00Z'),
    e3: await event(org1, u.org1, 'Called Off', 'cancelled', '2026-06-12T09:00:00Z', '2026-06-12T17:00:00Z'),
    e4: await event(org2, u.org2, 'Other Play', 'completed', '2026-06-11T09:00:00Z', '2026-06-11T17:00:00Z'),
  };
  await pg.query(`INSERT INTO event_faculty (event_id, user_id, assigned_by) VALUES ($1, $2, $3)`, [e.e1, u.fac, u.admin]);

  await pg.query(`INSERT INTO ticket_signing_keys (kid, public_key, kms_key_arn) VALUES ('k1', decode(repeat('ab', 32), 'hex'), 'arn:test')`);
  const tt: Record<string, string> = {};
  for (const [k, ev] of Object.entries(e)) tt[k] = await one(`INSERT INTO ticket_types (event_id, name, capacity) VALUES ($1, 'General', 50) RETURNING id`, [ev]);

  const register = async (ev: keyof typeof e, who: string, status: 'confirmed' | 'waitlisted' | 'cancelled', created: string, ticket: 'valid' | 'revoked' | null = status === 'confirmed' ? 'valid' : null) => {
    const reg = await one(`INSERT INTO registrations (event_id, ticket_type_id, user_id, status, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [e[ev], tt[ev], who, status, at(created)]);
    let ticketId: string | null = null;
    if (ticket) {
      ticketId = await one(
        `INSERT INTO tickets (registration_id, event_id, user_id, ticket_type_id, kid, status, expires_at, revoked_at)
         VALUES ($1, $2, $3, $4, 'k1', $5, $6, $7) RETURNING id`,
        [reg, e[ev], who, tt[ev], ticket, at('2026-12-31T00:00:00Z'), ticket === 'revoked' ? at('2026-06-09T00:00:00Z') : null]);
    }
    return { reg, ticketId };
  };
  const r = {
    s1: await register('e1', u.s1, 'confirmed', '2026-06-01T10:00:00Z'),
    s2: await register('e1', u.s2, 'confirmed', '2026-06-02T10:00:00Z'),
    s3: await register('e1', u.s3, 'confirmed', '2026-06-14T20:00:00Z'), // 01:30 on 15 June in Asia/Kolkata
    s4: await register('e1', u.s4, 'confirmed', '2026-06-03T10:00:00Z', 'revoked'),
    s5: await register('e1', u.s5, 'cancelled', '2026-06-03T11:00:00Z'),
    s6: await register('e1', u.s6, 'waitlisted', '2026-06-03T12:00:00Z'),
    s7: await register('e1', u.s7, 'confirmed', '2026-06-04T10:00:00Z'),
    s1e2: await register('e2', u.s1, 'confirmed', '2026-06-05T10:00:00Z'),
    s1e3: await register('e3', u.s1, 'confirmed', '2026-06-05T11:00:00Z'),
    s1e4: await register('e4', u.s1, 'confirmed', '2026-06-05T12:00:00Z'),
  };

  const gate = (ev: string, name: string) => one(`INSERT INTO gates (event_id, name) VALUES ($1, $2) RETURNING id`, [ev, name]);
  const g = { g1: await gate(e.e1, 'North'), g2: await gate(e.e1, 'South'), g4: await gate(e.e4, 'Main') };
  const device = (gateId: string, ev: string, name: string) => one(
    `INSERT INTO scanner_devices (event_id, gate_id, name, public_key, token_hash) VALUES ($1, $2, $3, 'pk', decode(md5($3), 'hex')) RETURNING id`, [ev, gateId, name]);
  const d = { d1: await device(g.g1, e.e1, 'Scanner A'), d2: await device(g.g2, e.e1, 'Scanner B') };

  const scan = async (o: { gate: string; device: string | null; ticket: string | null; dir?: string; method?: string; result: string; scanned: string; received?: string; local?: string; ev?: string }) => {
    const scanId = crypto.randomUUID();
    const sid = await one(
      `INSERT INTO scan_events (scan_id, event_id, gate_id, device_id, ticket_id, direction, method, result, local_result, scanned_at, received_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [scanId, o.ev ?? e.e1, o.gate, o.device, o.ticket, o.dir ?? 'entry', o.method ?? 'qr_online', o.result, o.local ?? null, at(o.scanned), at(o.received ?? o.scanned)]);
    return { id: sid, scanId };
  };
  const attend = (reg: string, ticket: string | null, gateId: string, scanRowId: string | null, when: string, o: { dir?: string; method?: string; by?: string } = {}) =>
    pg.query(
      `INSERT INTO attendance_records (event_id, registration_id, ticket_id, gate_id, scan_event_id, direction, method, marked_by, manual_reason, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [e.e1, reg, ticket, gateId, scanRowId, o.dir ?? 'entry', o.method ?? 'qr_online', o.by ?? null, o.by ? 'Scanner offline, verified by roll call' : null, at(when)]);

  const sc1 = await scan({ gate: g.g1, device: d.d1, ticket: r.s1.ticketId, result: 'accepted', scanned: '2026-06-10T10:00:00Z' });
  await attend(r.s1.reg, r.s1.ticketId, g.g1, sc1.id, '2026-06-10T10:00:00Z');
  await scan({ gate: g.g1, device: d.d1, ticket: r.s1.ticketId, result: 'duplicate', scanned: '2026-06-10T10:05:00Z' });
  const sc1x = await scan({ gate: g.g1, device: d.d1, ticket: r.s1.ticketId, dir: 'exit', result: 'accepted', scanned: '2026-06-10T12:00:00Z' });
  await attend(r.s1.reg, r.s1.ticketId, g.g1, sc1x.id, '2026-06-10T12:00:00Z', { dir: 'exit' });
  await scan({ gate: g.g2, device: d.d2, ticket: r.s4.ticketId, result: 'revoked', scanned: '2026-06-10T10:10:00Z' });
  const off = await scan({ gate: g.g2, device: d.d2, ticket: r.s2.ticketId, method: 'qr_offline', result: 'accepted', local: 'accepted', scanned: '2026-06-10T09:30:00Z', received: '2026-06-10T10:30:00Z' });
  await attend(r.s2.reg, r.s2.ticketId, g.g2, off.id, '2026-06-10T09:30:00Z', { method: 'qr_offline' });
  await attend(r.s7.reg, null, g.g2, null, '2026-06-10T11:00:00Z', { method: 'manual', by: u.org1 });
  // The same ticket was also accepted at the North gate while South was offline: a cross-gate conflict.
  const dup = await scan({ gate: g.g1, device: d.d1, ticket: r.s2.ticketId, result: 'accepted', scanned: '2026-06-10T09:45:00Z' });

  const conflict = (ev: string, ticket: string | null, kind: string, status: string, scans: string[], detected: string, resolved?: { by: string; at: string; note: string }) => one(
    `INSERT INTO scan_conflicts (event_id, ticket_id, kind, status, scan_ids, detected_at, resolved_by, resolved_at, resolution_note)
     VALUES ($1, $2, $3, $4, $5::uuid[], $6, $7, $8, $9) RETURNING id`,
    [ev, ticket, kind, status, scans, at(detected), resolved?.by ?? null, resolved ? at(resolved.at) : null, resolved?.note ?? null]);
  const c = {
    open: await conflict(e.e1, r.s2.ticketId, 'offline_double_entry', 'open', [off.scanId, dup.scanId], '2026-06-10T10:31:00Z'),
    resolved: await conflict(e.e1, r.s1.ticketId, 'duplicate_entry', 'resolved', [], '2026-06-10T10:06:00Z', { by: u.org1, at: '2026-06-11T08:00:00Z', note: 'Re-scan, same person' }),
    other: await conflict(e.e4, null, 'wrong_gate', 'open', [], '2026-06-11T10:00:00Z'),
  };

  // Assistant: two conversations on E1 asking the same question; one answered with sources, one unanswered follow-up.
  const conv1 = await one(`INSERT INTO assistant_conversations (event_id, user_id, created_at) VALUES ($1, $2, $3) RETURNING id`, [e.e1, u.s1, at('2026-06-09T10:00:00Z')]);
  const conv2 = await one(`INSERT INTO assistant_conversations (event_id, user_id, created_at) VALUES ($1, $2, $3) RETURNING id`, [e.e1, u.s2, at('2026-06-09T11:00:00Z')]);
  const msg = (conv: string, ev: string, role: string, content: string, answered: boolean | null, cites: unknown[], when: string, helpful: boolean | null = null) => one(
    `INSERT INTO assistant_messages (conversation_id, event_id, role, content, answered, citations, helpful, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [conv, ev, role, content, answered, JSON.stringify(cites), helpful, at(when)]);
  await msg(conv1, e.e1, 'user', 'When does it start?', null, [], '2026-06-09T10:01:00Z');
  await msg(conv1, e.e1, 'assistant', 'At 9am.', true, [{ title: 'Schedule' }], '2026-06-09T10:01:05Z', true);
  const q2 = await msg(conv1, e.e1, 'user', 'Is parking free?', null, [], '2026-06-09T10:02:00Z');
  await msg(conv1, e.e1, 'assistant', 'I do not have that information.', false, [], '2026-06-09T10:02:05Z');
  await msg(conv2, e.e1, 'user', '  when does   it START? ', null, [], '2026-06-09T11:01:00Z');
  await msg(conv2, e.e1, 'assistant', 'Around nine.', true, [], '2026-06-09T11:01:05Z');
  await pg.query(`INSERT INTO unanswered_questions (event_id, message_id, question, status, forwarded_at, asked_at) VALUES ($1, $2, 'Is parking free?', 'open', $3, $4)`, [e.e1, q2, at('2026-06-09T10:03:00Z'), at('2026-06-09T10:02:00Z')]);
  const conv4 = await one(`INSERT INTO assistant_conversations (event_id, user_id, created_at) VALUES ($1, $2, $3) RETURNING id`, [e.e4, u.s1, at('2026-06-10T10:00:00Z')]);
  await msg(conv4, e.e4, 'user', 'Secret question for another organizer', null, [], '2026-06-10T10:01:00Z');

  await pg.query(`INSERT INTO organizer_followers (organizer_id, user_id, followed_at) VALUES ($1, $2, $5), ($1, $3, $6), ($1, $4, $7)`,
    [org1, u.s1, u.s2, u.s3, at('2026-05-01T10:00:00Z'), at('2026-06-01T10:00:00Z'), at('2026-06-10T10:00:00Z')]);
  await pg.query(`INSERT INTO analytics_events (event_id, user_id, kind, props, occurred_at) VALUES ($1, $2, 'organizer_profile_viewed', $3, $4), ($1, $2, 'event_viewed', '{}', $4)`,
    [e.e1, u.s1, JSON.stringify({ organizerId: org1 }), at('2026-06-08T10:00:00Z')]);

  return { pg, db, u, org1, org2, e, g, d, r, c, tt, close: () => pg.close() };
}
