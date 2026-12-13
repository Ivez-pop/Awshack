import { z } from 'zod';
import type { Db } from '../../database/types';
import { IdSchema } from '../../shared/validation';
import type { NOTIFICATION_CATEGORIES } from '../../shared/types';
import type { EmailSender } from './ports';

type Category = (typeof NOTIFICATION_CATEGORIES)[number];

/** Email attempts before a delivery is marked failed, and the wait after attempt n (n = 1..4). */
export const MAX_EMAIL_ATTEMPTS = 5;
const RETRY_AFTER_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000];
/** While a claimed email is being sent, no other worker may pick it up; long enough for one SES call. */
const CLAIM_LEASE = '15 minutes';

class InvalidEvent extends Error {}

const PAYLOADS = {
  'registration.confirmed': z.object({ registrationId: IdSchema }),
  'registration.cancelled': z.object({ registrationId: IdSchema }),
  'event.updated': z.object({ eventId: IdSchema, version: z.number().int(), changedFields: z.array(z.string()), postponed: z.boolean().optional() }),
  'event.cancelled': z.object({ eventId: IdSchema, reason: z.string().default('') }),
  'event.published': z.object({ eventId: IdSchema }),
  'announcement.published': z.object({ announcementId: IdSchema }),
} as const;
type Handled = keyof typeof PAYLOADS;

const TIME_FIELDS = ['starts_at', 'ends_at'];
const VENUE_FIELDS = ['venue_name', 'venue_address'];

const when = (d: Date | null) => (d ? `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'a time to be announced');
const where = (name: string | null, address: string | null) => [name, address].filter(Boolean).join(', ') || 'a venue to be announced';

interface EventRow { id: string; title: string; starts_at: Date | null; venue_name: string | null; venue_address: string | null }

interface FanOut {
  /** SELECT producing (user_id uuid, f_in boolean, f_em boolean): recipients and their per-organizer switches. */
  recipients: string;
  params: unknown[];
  category: Category;
  mandatory: boolean;
  eventId: string | null;
  title: string;
  body: string;
  dedupeKey: string;
}

/**
 * Background processing for Module 07, run by the API process (server.ts) on an interval and after publishing.
 *  1. Outbox: each unconsumed domain event becomes notifications for its recipients, in one transaction per event.
 *     A notification is unique per (user, dedupe key), so a re-delivered or re-processed event never notifies twice.
 *  2. Email: queued deliveries are claimed with a lease (SKIP LOCKED, safe with several API instances), sent, and
 *     marked sent, retried with backoff, or failed with the provider's error.
 */
export class NotificationWorker {
  constructor(private readonly db: Db, private readonly email: EmailSender, private readonly now: () => Date = () => new Date()) {}

  async runOnce() {
    const events = await this.processOutbox();
    const emails = await this.dispatchEmails();
    return { events, ...emails };
  }

  /** Consumes up to `max` outbox events; returns how many were consumed. */
  async processOutbox(max = 100): Promise<number> {
    let n = 0;
    while (n < max) {
      let current: string | undefined;
      let consumed: boolean;
      try {
        consumed = await this.db.transaction(async (tx) => {
          // Events that failed before are tried after the others, so one failing event cannot hold up the queue.
          const { rows } = await tx.query<{ id: string; type: string; payload: unknown }>(
            'SELECT id, type, payload FROM outbox_events WHERE notified_at IS NULL ORDER BY notify_error IS NOT NULL, id LIMIT 1 FOR UPDATE SKIP LOCKED');
          const row = rows[0];
          if (!row) return false;
          current = row.id;
          let error: string | null = null;
          try {
            if (row.type in PAYLOADS) await this.handle(tx, row.type as Handled, row.payload);
          } catch (e) {
            if (!(e instanceof InvalidEvent)) throw e; // database errors roll back; the event is retried on the next run
            error = e.message; // a malformed event would fail forever: record why and move on
          }
          await tx.query('UPDATE outbox_events SET notified_at = $2, notify_error = $3 WHERE id = $1', [row.id, this.now(), error]);
          return true;
        });
      } catch (e) {
        // Rolled back: the event stays unconsumed and is retried next run; the error is kept for operators.
        if (current) await this.db.query('UPDATE outbox_events SET notify_error = $2 WHERE id = $1', [current, `Retrying: ${String((e as Error).message ?? e).slice(0, 480)}`]);
        break;
      }
      if (!consumed) break;
      n++;
    }
    return n;
  }

  private async event(tx: Db, eventId: string): Promise<EventRow> {
    const { rows } = await tx.query<EventRow>('SELECT id, title, starts_at, venue_name, venue_address FROM events WHERE id = $1', [eventId]);
    if (!rows[0]) throw new InvalidEvent(`Event ${eventId} does not exist.`);
    return rows[0];
  }

  private async handle(tx: Db, type: Handled, raw: unknown): Promise<void> {
    const parsed = PAYLOADS[type].safeParse(raw);
    if (!parsed.success) throw new InvalidEvent(`Invalid ${type} payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
    const p = parsed.data as Record<string, unknown>;
    const registrants = (statuses: string) =>
      `SELECT user_id, true AS f_in, true AS f_em FROM registrations WHERE event_id = $1 AND status IN (${statuses})`;

    switch (type) {
      case 'registration.confirmed':
      case 'registration.cancelled': {
        const { rows } = await tx.query<{ user_id: string; event_id: string }>('SELECT user_id, event_id FROM registrations WHERE id = $1', [p.registrationId]);
        if (!rows[0]) throw new InvalidEvent(`Registration ${String(p.registrationId)} does not exist.`);
        const e = await this.event(tx, rows[0].event_id);
        const confirmed = type === 'registration.confirmed';
        return this.fanOut(tx, {
          recipients: 'SELECT $1::uuid AS user_id, true AS f_in, true AS f_em', params: [rows[0].user_id],
          category: 'registration', mandatory: true, eventId: e.id, dedupeKey: `${type}:${String(p.registrationId)}`,
          title: confirmed ? `Registration confirmed: ${e.title}` : `Registration cancelled: ${e.title}`,
          body: confirmed
            ? `You are registered for ${e.title} on ${when(e.starts_at)} at ${where(e.venue_name, e.venue_address)}.`
            : `Your registration for ${e.title} has been cancelled.`,
        });
      }
      case 'event.updated': {
        const changed = p.changedFields as string[];
        const time = changed.some((f) => TIME_FIELDS.includes(f));
        const venue = changed.some((f) => VENUE_FIELDS.includes(f));
        if (!time && !venue) return; // other edits (description, images...) are not worth an interruption
        const e = await this.event(tx, p.eventId as string);
        const what = p.postponed ? 'postponed' : time && venue ? 'rescheduled and moved' : time ? 'rescheduled' : 'moved to a new venue';
        return this.fanOut(tx, {
          recipients: registrants("'confirmed', 'waitlisted'"), params: [e.id],
          category: 'event_update', mandatory: true, eventId: e.id, dedupeKey: `event.updated:${e.id}:v${String(p.version)}`,
          title: `${e.title} has been ${what}`,
          body: `${e.title} now takes place on ${when(e.starts_at)} at ${where(e.venue_name, e.venue_address)}.`,
        });
      }
      case 'event.cancelled': {
        const e = await this.event(tx, p.eventId as string);
        const reason = (p.reason as string).trim();
        return this.fanOut(tx, {
          recipients: registrants("'confirmed', 'waitlisted'"), params: [e.id],
          category: 'event_update', mandatory: true, eventId: e.id, dedupeKey: `event.cancelled:${e.id}`,
          title: `${e.title} has been cancelled`,
          body: `${e.title}, planned for ${when(e.starts_at)}, has been cancelled.${reason ? ` Reason: ${reason}` : ''}`,
        });
      }
      case 'event.published': {
        const e = await this.event(tx, p.eventId as string);
        return this.fanOut(tx, {
          recipients: `SELECT f.user_id, f.notify_in_app AS f_in, f.notify_email AS f_em
                         FROM organizer_followers f JOIN events e ON e.organizer_id = f.organizer_id WHERE e.id = $1`, params: [e.id],
          category: 'organizer_followed', mandatory: false, eventId: e.id, dedupeKey: `event.published:${e.id}`,
          title: `New event: ${e.title}`,
          body: `An organizer you follow published ${e.title}, on ${when(e.starts_at)} at ${where(e.venue_name, e.venue_address)}.`,
        });
      }
      case 'announcement.published': {
        const { rows } = await tx.query<{ event_id: string; title: string; body: string; notify: boolean }>(
          `SELECT event_id, title, body, notify_registrants AS notify FROM event_announcements
            WHERE id = $1 AND status = 'published' AND deleted_at IS NULL`, [p.announcementId]);
        const a = rows[0];
        if (!a?.notify) return; // deleted or unpublished since, or notifications switched off
        const e = await this.event(tx, a.event_id);
        return this.fanOut(tx, {
          recipients: registrants("'confirmed'"), params: [e.id],
          category: 'announcement', mandatory: false, eventId: e.id, dedupeKey: `announcement.published:${String(p.announcementId)}`,
          title: `${e.title}: ${a.title}`, body: a.body,
        });
      }
    }
  }

  /** One statement: notifications for every recipient whose preferences allow a channel, plus a delivery row per channel. */
  private async fanOut(tx: Db, f: FanOut): Promise<void> {
    const n = f.params.length;
    const $ = (i: number) => `$${n + i}`;
    await tx.query(
      `WITH rcpt AS (SELECT DISTINCT ON (user_id) user_id, f_in, f_em FROM (${f.recipients}) r0),
       pref AS (
         SELECT r.user_id,
                ${$(2)}::boolean OR (r.f_in AND COALESCE(pi.enabled, true)) AS in_app,
                ${$(2)}::boolean OR (r.f_em AND COALESCE(pe.enabled, true)) AS email
           FROM rcpt r
           JOIN users u ON u.id = r.user_id AND u.status = 'active'
           LEFT JOIN notification_preferences pi ON pi.user_id = r.user_id AND pi.category = ${$(1)}::text AND pi.channel = 'in_app'
           LEFT JOIN notification_preferences pe ON pe.user_id = r.user_id AND pe.category = ${$(1)}::text AND pe.channel = 'email'),
       n AS (
         INSERT INTO notifications (user_id, category, event_id, title, body, dedupe_key, created_at)
         SELECT user_id, ${$(1)}::text, ${$(3)}::uuid, ${$(4)}::text, ${$(5)}::text, ${$(6)}::text, ${$(7)}::timestamptz FROM pref WHERE in_app OR email
         ON CONFLICT (user_id, dedupe_key) DO NOTHING
         RETURNING id, user_id)
       INSERT INTO notification_deliveries (notification_id, channel, status, next_attempt_at, created_at, updated_at)
       SELECT n.id, c.channel, CASE WHEN c.channel = 'in_app' THEN 'sent' ELSE 'queued' END, ${$(7)}, ${$(7)}, ${$(7)}
         FROM n JOIN pref p ON p.user_id = n.user_id CROSS JOIN (VALUES ('in_app'), ('email')) c(channel)
        WHERE (c.channel = 'in_app' AND p.in_app) OR (c.channel = 'email' AND p.email)`,
      [...f.params, f.category, f.mandatory, f.eventId, f.title, f.body, f.dedupeKey, this.now()]);
  }

  /** Sends up to `max` due emails. */
  async dispatchEmails(max = 50) {
    const now = this.now();
    const { rows } = await this.db.query<{ id: string; attempts: number; title: string; body: string; email: string }>(
      `WITH due AS (
         SELECT id FROM notification_deliveries
          WHERE channel = 'email' AND status = 'queued' AND next_attempt_at <= $1
          ORDER BY next_attempt_at LIMIT $2 FOR UPDATE SKIP LOCKED),
       claimed AS (
         UPDATE notification_deliveries d SET attempts = d.attempts + 1, next_attempt_at = $1::timestamptz + interval '${CLAIM_LEASE}', updated_at = $1
           FROM due WHERE d.id = due.id RETURNING d.id, d.notification_id, d.attempts)
       SELECT c.id, c.attempts, n.title, n.body, u.email::text AS email
         FROM claimed c JOIN notifications n ON n.id = c.notification_id JOIN users u ON u.id = n.user_id`, [now, max]);

    const out = { sent: 0, retrying: 0, failed: 0 };
    for (const d of rows) {
      let providerMessageId: string;
      try {
        ({ providerMessageId } = await this.email.send({ to: d.email, subject: d.title, text: d.body }));
      } catch (e) {
        const err = e as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
        const code = err.$metadata?.httpStatusCode;
        // 4xx from the provider (rejected address, unverified sender...) will not succeed on retry; throttling (429) will.
        const permanent = code !== undefined && code >= 400 && code < 500 && code !== 429;
        const last = permanent || d.attempts >= MAX_EMAIL_ATTEMPTS;
        const message = `${err.name ?? 'Error'}: ${err.message ?? String(e)}`.slice(0, 500);
        await this.db.query(
          `UPDATE notification_deliveries SET status = $2, last_error = $3, next_attempt_at = $4, updated_at = $5 WHERE id = $1`,
          [d.id, last ? 'failed' : 'queued', message, new Date(this.now().getTime() + (RETRY_AFTER_MS[d.attempts - 1] ?? 0)), this.now()]);
        if (last) out.failed++; else out.retrying++;
        continue;
      }
      // Only a provider error counts as a failed send. If this update fails, the delivery keeps its claim lease and is
      // retried after it expires (at-least-once), instead of being re-sent within a minute as if the provider had failed.
      await this.db.query(`UPDATE notification_deliveries SET status = 'sent', provider_message_id = $2, last_error = NULL, updated_at = $3 WHERE id = $1`,
        [d.id, providerMessageId, this.now()]);
      out.sent++;
    }
    return out;
  }
}
