import type { EmailSender } from '../../../src/modules/notifications';
import type { createFixture } from '../analytics/fixture';

/** Test double for the SES adapter: records what would be sent, or fails like the provider would. */
export class FakeEmail implements EmailSender {
  sent: { to: string; subject: string; text: string }[] = [];
  attempts = 0;
  fail: { name: string; message: string; status: number } | null = null;
  reset() { this.sent = []; this.attempts = 0; this.fail = null; }
  async send(i: { to: string; subject: string; text: string }) {
    this.attempts++;
    if (this.fail) throw Object.assign(new Error(this.fail.message), { name: this.fail.name, $metadata: { httpStatusCode: this.fail.status } });
    this.sent.push(i);
    return { providerMessageId: `msg-${this.sent.length}` };
  }
}

/**
 * Adds the communication cast to the analytics fixture. E2 "Future Fair" (Robotics Club, published):
 *   confirmed s1 (fixture), s2, s3 | waitlisted s6 | cancelled s5 | faculty assigned | followers of Robotics Club: s1, s2, s3 (fixture).
 * E1 is completed (rooms read-only); E4 belongs to Drama Club. A draft event E5 is added for visibility checks.
 */
export async function setupCommunication(fx: Awaited<ReturnType<typeof createFixture>>) {
  const reg = (who: string, status: string) => fx.pg.query(
    'INSERT INTO registrations (event_id, ticket_type_id, user_id, status) VALUES ($1, $2, $3, $4)', [fx.e.e2, fx.tt.e2, who, status]);
  await reg(fx.u.s2, 'confirmed'); await reg(fx.u.s3, 'confirmed'); await reg(fx.u.s6, 'waitlisted'); await reg(fx.u.s5, 'cancelled');
  await fx.pg.query('INSERT INTO event_faculty (event_id, user_id, assigned_by) VALUES ($1, $2, $3)', [fx.e.e2, fx.u.fac, fx.u.admin]);
  const e5 = (await fx.pg.query<{ id: string }>(
    `INSERT INTO events (organizer_id, created_by, title, category, status) VALUES ($1, $2, 'Secret Draft', 'tech', 'draft') RETURNING id`, [fx.org1, fx.u.org1])).rows[0]!.id;
  return { e5 };
}
