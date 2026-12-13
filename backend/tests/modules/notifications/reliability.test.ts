import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SESv2Client } from '@aws-sdk/client-sesv2';
import { CommsAccess, NotificationWorker, RoomsService, SesEmailSender } from '../../../src/modules/notifications';
import type { Db } from '../../../src/database/types';
import { emitDomainEvent } from '../../../src/shared/outbox';
import type { Principal } from '../../../src/shared/types';
import { createFixture } from '../analytics/fixture';
import { FakeEmail, setupCommunication } from './setup';

type Fx = Awaited<ReturnType<typeof createFixture>>;
let fx: Fx;
const org1: Principal = { kind: 'user', userId: 'sub-org1', roles: ['organizer'] };

/** Wraps a Db so that statements matching `fail` throw, inside and outside transactions. */
const faulty = (inner: Db, fail: (sql: string, params: readonly unknown[]) => boolean): Db => {
  const wrap = (d: Db): Db => ({
    query: (sql, params = []) => (fail(sql, params) ? Promise.reject(new Error('simulated database failure')) : d.query(sql, params)),
    transaction: (fn) => d.transaction((tx) => fn(wrap(tx))),
  });
  return wrap(inner);
};

beforeAll(async () => { fx = await createFixture(); await setupCommunication(fx); }, 60_000);
afterAll(() => fx.close());
beforeEach(() => fx.pg.exec('DELETE FROM notification_deliveries; DELETE FROM notifications; DELETE FROM outbox_events;'));

describe('transaction integrity', () => {
  it('an announcement and its outbox event commit together or not at all', async () => {
    const db = faulty(fx.db, (sql) => sql.includes('INSERT INTO outbox_events'));
    const rooms = new RoomsService(db, new CommsAccess(fx.db));
    await expect(rooms.createAnnouncement(org1, fx.e.e2, { title: 'Rolled back', body: 'x', notifyRegistrants: true, publish: true, pinned: false }))
      .rejects.toThrow('simulated database failure');
    expect((await fx.pg.query(`SELECT 1 FROM event_announcements WHERE title = 'Rolled back'`)).rows).toHaveLength(0);
    expect((await fx.pg.query('SELECT 1 FROM outbox_events')).rows).toHaveLength(0);
  });

  it('a fan-out failure rolls back the event\'s notifications and leaves the event to retry', async () => {
    await emitDomainEvent(fx.db, fx.e.e2, { type: 'event.cancelled', eventId: fx.e.e2, reason: 'x' });
    // Fails after nothing has been written for the event: the INSERT ... SELECT runs as one statement.
    const w = new NotificationWorker(faulty(fx.db, (sql) => sql.includes('INSERT INTO notifications')), new FakeEmail());
    expect(await w.processOutbox()).toBe(0);
    expect((await fx.pg.query('SELECT 1 FROM notifications')).rows).toHaveLength(0);
    expect((await fx.pg.query('SELECT notified_at, notify_error FROM outbox_events')).rows[0]).toEqual({ notified_at: null, notify_error: 'Retrying: simulated database failure' });
    expect(await new NotificationWorker(fx.db, new FakeEmail()).processOutbox()).toBe(1);
    expect((await fx.pg.query('SELECT notify_error FROM outbox_events')).rows[0]).toEqual({ notify_error: null });
    expect((await fx.pg.query('SELECT 1 FROM notifications')).rows).toHaveLength(4);
  });
});

describe('background job failures', () => {
  it('an event that keeps failing does not block the events queued after it', async () => {
    await emitDomainEvent(fx.db, fx.r.s1e2.reg, { type: 'registration.confirmed', registrationId: fx.r.s1e2.reg });
    await emitDomainEvent(fx.db, fx.e.e2, { type: 'event.cancelled', eventId: fx.e.e2, reason: 'x' });
    const poisoned = (_: string, params: readonly unknown[]) => params.includes(`registration.confirmed:${fx.r.s1e2.reg}`);
    const w = new NotificationWorker(faulty(fx.db, (sql, p) => sql.includes('INSERT INTO notifications') && poisoned(sql, p)), new FakeEmail());
    expect(await w.processOutbox()).toBe(0); // first event fails, run stops
    expect(await w.processOutbox()).toBe(1); // next run: the cancellation goes first, then the failing one stops the run again
    expect((await fx.pg.query(`SELECT count(*)::int AS c FROM notifications WHERE dedupe_key LIKE 'event.cancelled:%'`)).rows[0]).toEqual({ c: 4 });
    expect((await fx.pg.query(`SELECT type, notify_error FROM outbox_events WHERE notified_at IS NULL`)).rows)
      .toEqual([{ type: 'registration.confirmed', notify_error: 'Retrying: simulated database failure' }]);
    // runOnce still sends emails when the outbox step fails.
    const r = await w.runOnce();
    expect(r.sent).toBe(4);
  });

  it('a failed email is never recorded as delivered', async () => {
    await emitDomainEvent(fx.db, fx.r.s1e2.reg, { type: 'registration.confirmed', registrationId: fx.r.s1e2.reg });
    const email = new FakeEmail();
    email.fail = { name: 'Throttling', message: 'Rate exceeded', status: 429 };
    const w = new NotificationWorker(fx.db, email);
    await w.runOnce();
    const d = (await fx.pg.query(`SELECT status, provider_message_id, attempts, last_error FROM notification_deliveries WHERE channel = 'email'`)).rows[0];
    expect(d).toEqual({ status: 'queued', provider_message_id: null, attempts: 1, last_error: 'Throttling: Rate exceeded' });
    // A send that "succeeds" without a provider id is treated as a failure, not a delivery.
    const ses = { send: async () => ({}) } as unknown as SESv2Client;
    await expect(new SesEmailSender(ses, 'events@example.edu').send({ to: 'a@example.edu', subject: 's', text: 't' })).rejects.toThrow(/no message id/);
  });

  it('a database failure after sending leaves the email claimed, not marked sent (retried after the lease: at-least-once)', async () => {
    await emitDomainEvent(fx.db, fx.r.s1e2.reg, { type: 'registration.confirmed', registrationId: fx.r.s1e2.reg });
    await new NotificationWorker(fx.db, new FakeEmail()).processOutbox();
    const email = new FakeEmail();
    const w = new NotificationWorker(faulty(fx.db, (sql) => sql.includes(`SET status = 'sent'`)), email);
    await expect(w.dispatchEmails()).rejects.toThrow('simulated database failure');
    expect(email.sent).toHaveLength(1);
    const d = (await fx.pg.query<{ status: string; next_attempt_at: Date }>(`SELECT status, next_attempt_at FROM notification_deliveries WHERE channel = 'email'`)).rows[0]!;
    expect(d.status).toBe('queued');
    expect(d.next_attempt_at.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
  });
});

describe('SES adapter', () => {
  it('sends a plain-text message from the configured address and returns the SES message id', async () => {
    const commands: unknown[] = [];
    const ses = { send: async (c: { input: unknown }) => { commands.push(c.input); return { MessageId: 'ses-123' }; } } as unknown as SESv2Client;
    const r = await new SesEmailSender(ses, 'events@example.edu').send({ to: 'student@example.edu', subject: 'Hello', text: 'Body' });
    expect(r).toEqual({ providerMessageId: 'ses-123' });
    expect(commands[0]).toEqual({
      FromEmailAddress: 'events@example.edu',
      Destination: { ToAddresses: ['student@example.edu'] },
      Content: { Simple: { Subject: { Data: 'Hello', Charset: 'UTF-8' }, Body: { Text: { Data: 'Body', Charset: 'UTF-8' } } } },
    });
  });
});
