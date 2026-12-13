import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InboxService, NotificationWorker } from '../../../src/modules/notifications';
import { MAX_EMAIL_ATTEMPTS } from '../../../src/modules/notifications/worker';
import { EventAccess } from '../../../src/shared/event-access';
import { emitDomainEvent } from '../../../src/shared/outbox';
import type { Principal } from '../../../src/shared/types';
import { createFixture } from '../analytics/fixture';
import { FakeEmail, setupCommunication } from './setup';

type Fx = Awaited<ReturnType<typeof createFixture>>;
let fx: Fx;
let email: FakeEmail;
let clock: Date;
let worker: NotificationWorker;
let inbox: InboxService;
const as = (sub: string): Principal => ({ kind: 'user', userId: sub, roles: ['student'] });

beforeAll(async () => {
  fx = await createFixture();
  await setupCommunication(fx);
  email = new FakeEmail();
  worker = new NotificationWorker(fx.db, email, () => clock);
  inbox = new InboxService(fx.db, new EventAccess(fx.db));
}, 60_000);
afterAll(() => fx.close());
beforeEach(async () => {
  clock = new Date('2026-06-15T12:00:00Z');
  email.reset();
  // Each test starts with an empty inbox and outbox; fixture data (users, events, registrations) stays.
  await fx.pg.exec('DELETE FROM notification_deliveries; DELETE FROM notifications; DELETE FROM outbox_events; DELETE FROM notification_preferences;');
  await fx.pg.query('UPDATE organizer_followers SET notify_email = true, notify_in_app = true');
});

const notified = async (dedupe?: string) => (await fx.pg.query<{ user_id: string; category: string; title: string; body: string; channels: string }>(
  `SELECT n.user_id, n.category, n.title, n.body, string_agg(d.channel || ':' || d.status, ',' ORDER BY d.channel) AS channels
     FROM notifications n JOIN notification_deliveries d ON d.notification_id = n.id
    WHERE ($1::text IS NULL OR n.dedupe_key = $1) GROUP BY n.id ORDER BY n.user_id`, [dedupe ?? null])).rows;
const outboxError = async () => (await fx.pg.query<{ notify_error: string | null; notified: boolean }>('SELECT notify_error, notified_at IS NOT NULL AS notified FROM outbox_events')).rows;

describe('domain events become notifications', () => {
  it('registration confirmed: one in-app and one email notification for the registrant', async () => {
    await emitDomainEvent(fx.db, fx.r.s1e2.reg, { type: 'registration.confirmed', registrationId: fx.r.s1e2.reg, eventId: fx.e.e2 });
    expect(await worker.processOutbox()).toBe(1);
    const rows = await notified();
    expect(rows).toEqual([expect.objectContaining({ user_id: fx.u.s1, category: 'registration', channels: 'email:queued,in_app:sent' })]);
    expect(rows[0]!.title).toBe('Registration confirmed: Future Fair');
    expect(rows[0]!.body).toContain('2026-06-20 09:00 UTC');
  });

  it('the same domain event emitted twice, or processed twice, notifies once', async () => {
    for (let i = 0; i < 2; i++) await emitDomainEvent(fx.db, fx.r.s1e2.reg, { type: 'registration.cancelled', registrationId: fx.r.s1e2.reg, eventId: fx.e.e2 });
    await Promise.all([worker.processOutbox(), worker.processOutbox()]);
    await worker.processOutbox();
    expect(await notified()).toHaveLength(1);
    expect(await outboxError()).toEqual([{ notify_error: null, notified: true }, { notify_error: null, notified: true }]);
  });

  it('mandatory notifications ignore preferences (they cannot be stored as disabled through the API either)', async () => {
    await fx.pg.query(`INSERT INTO notification_preferences (user_id, category, channel, enabled) VALUES ($1, 'registration', 'email', false)`, [fx.u.s1]);
    await emitDomainEvent(fx.db, fx.r.s1e2.reg, { type: 'registration.confirmed', registrationId: fx.r.s1e2.reg, eventId: fx.e.e2 });
    await worker.processOutbox();
    expect((await notified())[0]!.channels).toBe('email:queued,in_app:sent');
    await expect(inbox.putPreferences(as('sub-s1'), { preferences: [{ category: 'event_update', channel: 'in_app', enabled: false }] }))
      .rejects.toMatchObject({ code: 'UNPROCESSABLE' });
  });

  it('time or venue changes notify confirmed and waitlisted registrants, not cancelled ones; other edits notify nobody', async () => {
    await emitDomainEvent(fx.db, fx.e.e2, { type: 'event.updated', eventId: fx.e.e2, version: 2, changedFields: ['description'] });
    await emitDomainEvent(fx.db, fx.e.e2, { type: 'event.updated', eventId: fx.e.e2, version: 3, changedFields: ['venue_name'] });
    await emitDomainEvent(fx.db, fx.e.e2, { type: 'event.updated', eventId: fx.e.e2, version: 4, changedFields: ['starts_at'], postponed: true });
    await worker.processOutbox();
    expect(await notified(`event.updated:${fx.e.e2}:v2`)).toHaveLength(0);
    const moved = await notified(`event.updated:${fx.e.e2}:v3`);
    expect(moved.map((n) => n.user_id).sort()).toEqual([fx.u.s1, fx.u.s2, fx.u.s3, fx.u.s6].sort()); // s5 cancelled: not notified
    expect(moved[0]!.title).toBe('Future Fair has been moved to a new venue');
    expect((await notified(`event.updated:${fx.e.e2}:v4`))[0]!.title).toBe('Future Fair has been postponed');
  });

  it('cancellation includes the reason', async () => {
    await emitDomainEvent(fx.db, fx.e.e2, { type: 'event.cancelled', eventId: fx.e.e2, reason: 'Hall flooded' });
    await worker.processOutbox();
    const rows = await notified();
    expect(rows).toHaveLength(4);
    expect(rows[0]!.body).toContain('Reason: Hall flooded');
  });

  it('a new event notifies followers, honouring per-organizer and per-channel preferences (optional category)', async () => {
    await fx.pg.query('UPDATE organizer_followers SET notify_email = false WHERE user_id = $1', [fx.u.s1]);
    await fx.pg.query(`INSERT INTO notification_preferences (user_id, category, channel, enabled) VALUES ($1, 'organizer_followed', 'in_app', false),
      ($2, 'organizer_followed', 'in_app', false), ($2, 'organizer_followed', 'email', false)`, [fx.u.s2, fx.u.s3]);
    await emitDomainEvent(fx.db, fx.e.e2, { type: 'event.published', eventId: fx.e.e2 });
    await worker.processOutbox();
    const rows = await notified();
    expect(rows.map((n) => [n.user_id, n.channels])).toEqual(expect.arrayContaining([
      [fx.u.s1, 'in_app:sent'], [fx.u.s2, 'email:queued'],
    ]));
    expect(rows).toHaveLength(2); // s3 switched both channels off
    expect((await inbox.list(as('sub-s2'), { limit: 25 })).items).toEqual([]); // email-only: not in the in-app inbox
  });

  it('suspended accounts are not notified', async () => {
    await fx.pg.query('INSERT INTO organizer_followers (organizer_id, user_id) VALUES ($1, $2)', [fx.org1, fx.u.suspended]);
    await emitDomainEvent(fx.db, fx.e.e2, { type: 'event.published', eventId: fx.e.e2 });
    await worker.processOutbox();
    expect((await notified()).map((n) => n.user_id)).not.toContain(fx.u.suspended);
    await fx.pg.query('DELETE FROM organizer_followers WHERE user_id = $1', [fx.u.suspended]);
  });

  it('a malformed event is recorded with its error and not retried; unknown types are skipped', async () => {
    await emitDomainEvent(fx.db, fx.e.e2, { type: 'event.cancelled', eventId: 'not-a-uuid' });
    await emitDomainEvent(fx.db, fx.e.e2, { type: 'registration.confirmed', registrationId: '00000000-0000-4000-8000-000000000000' });
    await emitDomainEvent(fx.db, fx.e.e2, { type: 'organizer.verified', organizerId: fx.org1 });
    expect(await worker.processOutbox()).toBe(3);
    const errs = await outboxError();
    expect(errs[0]!.notify_error).toMatch(/Invalid event.cancelled payload/);
    expect(errs[1]!.notify_error).toMatch(/does not exist/);
    expect(errs[2]).toEqual({ notify_error: null, notified: true });
    expect(await worker.processOutbox()).toBe(0);
  });
});

describe('email delivery', () => {
  const deliveries = async () => (await fx.pg.query<{ status: string; attempts: number; last_error: string | null; provider_message_id: string | null; next_attempt_at: Date }>(
    `SELECT status, attempts, last_error, provider_message_id, next_attempt_at FROM notification_deliveries WHERE channel = 'email'`)).rows;
  const queueOne = async () => {
    await emitDomainEvent(fx.db, fx.r.s1e2.reg, { type: 'registration.confirmed', registrationId: fx.r.s1e2.reg, eventId: fx.e.e2 });
    await worker.processOutbox();
  };

  it('sends to the user\'s address and records the provider message id', async () => {
    await queueOne();
    expect(await worker.dispatchEmails()).toEqual({ sent: 1, retrying: 0, failed: 0 });
    expect(email.sent).toEqual([expect.objectContaining({ to: 'sub-s1@example.edu', subject: 'Registration confirmed: Future Fair' })]);
    expect(await deliveries()).toEqual([expect.objectContaining({ status: 'sent', attempts: 1, provider_message_id: 'msg-1', last_error: null })]);
    expect(await worker.dispatchEmails()).toEqual({ sent: 0, retrying: 0, failed: 0 }); // never sent twice
  });

  it('retries transient failures with backoff, then marks the delivery failed with the error', async () => {
    await queueOne();
    email.fail = { name: 'ServiceUnavailable', message: 'try later', status: 503 };
    expect(await worker.dispatchEmails()).toEqual({ sent: 0, retrying: 1, failed: 0 });
    let [d] = await deliveries();
    expect(d).toMatchObject({ status: 'queued', attempts: 1, last_error: 'ServiceUnavailable: try later' });
    expect(d!.next_attempt_at.toISOString()).toBe('2026-06-15T12:01:00.000Z');
    expect(await worker.dispatchEmails()).toEqual({ sent: 0, retrying: 0, failed: 0 }); // not due yet
    for (let i = 2; i <= MAX_EMAIL_ATTEMPTS; i++) {
      clock = new Date(clock.getTime() + 3 * 3600_000);
      await worker.dispatchEmails();
    }
    [d] = await deliveries();
    expect(d).toMatchObject({ status: 'failed', attempts: MAX_EMAIL_ATTEMPTS });
    expect(email.attempts).toBe(MAX_EMAIL_ATTEMPTS);
  });

  it('does not retry a rejection by the provider (4xx other than 429)', async () => {
    await queueOne();
    email.fail = { name: 'MessageRejected', message: 'Email address is not verified.', status: 400 };
    expect(await worker.dispatchEmails()).toEqual({ sent: 0, retrying: 0, failed: 1 });
    expect((await deliveries())[0]).toMatchObject({ status: 'failed', attempts: 1, last_error: 'MessageRejected: Email address is not verified.' });
  });

  it('two workers never send the same email', async () => {
    await queueOne();
    const [a, b] = await Promise.all([worker.dispatchEmails(), worker.dispatchEmails()]);
    expect(a.sent + b.sent).toBe(1);
    expect(email.sent).toHaveLength(1);
  });
});

describe('inbox and preferences', () => {
  it('lists, pages and marks the caller\'s own notifications only', async () => {
    for (const v of [2, 3, 4]) await emitDomainEvent(fx.db, fx.e.e2, { type: 'event.updated', eventId: fx.e.e2, version: v, changedFields: ['venue_name'] });
    for (let i = 0; i < 3; i++) { clock = new Date(clock.getTime() + 1000); await worker.processOutbox(1); }
    const p1 = await inbox.list(as('sub-s1'), { limit: 2 });
    expect(p1.items).toHaveLength(2);
    const p2 = await inbox.list(as('sub-s1'), { limit: 2, cursor: p1.nextCursor! });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.items, ...p2.items].map((n) => n.id)).size).toBe(3);

    const id = p1.items[0]!.id;
    await expect(inbox.markRead(as('sub-s2'), id)).rejects.toMatchObject({ code: 'NOT_FOUND' }); // someone else's
    await inbox.markRead(as('sub-s1'), id);
    expect((await inbox.list(as('sub-s1'), { limit: 25, unreadOnly: true })).items.map((n) => n.id)).not.toContain(id);
    await inbox.markAllRead(as('sub-s1'));
    expect((await inbox.list(as('sub-s1'), { limit: 25, unreadOnly: true })).items).toEqual([]);
    expect((await inbox.list(as('sub-s2'), { limit: 25, unreadOnly: true })).items).toHaveLength(3); // untouched
  });

  it('defaults every preference to enabled and stores changes per category and channel', async () => {
    const before = await inbox.preferences(as('sub-s1'));
    expect(before.preferences).toHaveLength(12);
    expect(before.preferences.every((p) => p.enabled)).toBe(true);
    expect(before.preferences.filter((p) => p.mandatory).map((p) => p.category)).toEqual(['registration', 'registration', 'event_update', 'event_update']);
    expect(before.organizers).toEqual([{ organizerId: fx.org1, name: 'Robotics Club', notifyEmail: true, notifyInApp: true }]);
    const after = await inbox.putPreferences(as('sub-s1'), { preferences: [{ category: 'announcement', channel: 'email', enabled: false }] });
    expect(after.preferences.find((p) => p.category === 'announcement' && p.channel === 'email')!.enabled).toBe(false);
    expect((await inbox.preferences(as('sub-s2'))).preferences.every((p) => p.enabled)).toBe(true); // another user's are untouched
  });

  it('per-organizer switches change only the caller\'s own follow', async () => {
    const r = await inbox.updateFollow(as('sub-s1'), fx.org1, { notifyEmail: false });
    expect(r).toMatchObject({ notifyEmail: false, notifyInApp: true, organizer: { id: fx.org1, name: 'Robotics Club', followerCount: 3 } });
    await expect(inbox.updateFollow(as('sub-s4'), fx.org1, { notifyEmail: false })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await fx.pg.query('SELECT 1 FROM organizer_followers WHERE notify_email = false')).rows).toHaveLength(1);
  });
});
