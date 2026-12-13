import type { z } from 'zod';
import type { Db } from '../../database/types';
import { AppError } from '../../shared';
import type { EventAccess } from '../../shared/event-access';
import { NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS, type Principal } from '../../shared/types';
import { keysetPage } from './paging';
import { MANDATORY_CATEGORIES, type NotificationPreferencesBody, type ListNotificationsQuery } from './schemas';

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** A user's own notifications and preferences. Every query is keyed by the caller's users.id; there is no way to name another user. */
export class InboxService {
  constructor(private readonly db: Db, private readonly access: EventAccess) {}

  async list(principal: Principal | null, q: z.infer<typeof ListNotificationsQuery>) {
    const a = await this.access.actor(principal);
    // Only notifications delivered in-app: one sent only by email (in-app switched off) is not part of the inbox.
    const page = await keysetPage<{ id: string; category: string; title: string; body: string; event_id: string | null; read_at: Date | null; created_at: Date }>(
      this.db,
      `SELECT n.id, n.category, n.title, n.body, n.event_id, n.read_at, n.created_at, n.created_at AS sk_ts
         FROM notifications n
        WHERE n.user_id = $1 AND ($2::boolean IS NOT TRUE OR n.read_at IS NULL)
          AND EXISTS (SELECT 1 FROM notification_deliveries d WHERE d.notification_id = n.id AND d.channel = 'in_app')`,
      [a.userId, q.unreadOnly ?? null], q.cursor, q.limit);
    return {
      items: page.items.map((n) => ({
        id: n.id, category: n.category, title: n.title, body: n.body, eventId: n.event_id, readAt: iso(n.read_at), createdAt: n.created_at.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  }

  async markRead(principal: Principal | null, id: string) {
    const a = await this.access.actor(principal);
    const r = await this.db.query('UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2', [id, a.userId]);
    if (r.rowCount === 0) throw new AppError('NOT_FOUND', 'Notification not found.');
    return { ok: true as const };
  }

  async markAllRead(principal: Principal | null) {
    const a = await this.access.actor(principal);
    await this.db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [a.userId]);
    return { ok: true as const };
  }

  async preferences(principal: Principal | null) {
    const a = await this.access.actor(principal);
    return this.load(a.userId);
  }

  async putPreferences(principal: Principal | null, body: z.infer<typeof NotificationPreferencesBody>) {
    const a = await this.access.actor(principal);
    const blocked = body.preferences.filter((p) => !p.enabled && MANDATORY_CATEGORIES.includes(p.category));
    if (blocked.length) {
      throw new AppError('UNPROCESSABLE', 'Registration and event-change notifications are mandatory and cannot be disabled.',
        { mandatory: blocked.map((p) => `${p.category}/${p.channel}`) });
    }
    if (body.preferences.length) {
      await this.db.query(
        `INSERT INTO notification_preferences (user_id, category, channel, enabled)
         SELECT $1, c, ch, en FROM unnest($2::text[], $3::text[], $4::boolean[]) AS t(c, ch, en)
         ON CONFLICT (user_id, category, channel) DO UPDATE SET enabled = EXCLUDED.enabled`,
        [a.userId, body.preferences.map((p) => p.category), body.preferences.map((p) => p.channel), body.preferences.map((p) => p.enabled)]);
    }
    return this.load(a.userId);
  }

  private async load(userId: string) {
    const [stored, follows] = await Promise.all([
      this.db.query<{ category: string; channel: string; enabled: boolean }>('SELECT category, channel, enabled FROM notification_preferences WHERE user_id = $1', [userId]),
      this.db.query<{ organizer_id: string; name: string; notify_email: boolean; notify_in_app: boolean }>(
        `SELECT f.organizer_id, o.name, f.notify_email, f.notify_in_app FROM organizer_followers f JOIN organizers o ON o.id = f.organizer_id
          WHERE f.user_id = $1 ORDER BY o.name, o.id`, [userId]),
    ]);
    const set = new Map(stored.rows.map((r) => [`${r.category}/${r.channel}`, r.enabled]));
    return {
      preferences: NOTIFICATION_CATEGORIES.flatMap((category) => NOTIFICATION_CHANNELS.map((channel) => {
        const mandatory = MANDATORY_CATEGORIES.includes(category);
        return { category, channel, enabled: mandatory || (set.get(`${category}/${channel}`) ?? true), mandatory };
      })),
      organizers: follows.rows.map((f) => ({ organizerId: f.organizer_id, name: f.name, notifyEmail: f.notify_email, notifyInApp: f.notify_in_app })),
    };
  }

  /** Module 02's PATCH /v1/organizers/{organizerId}/follow: the per-organizer switches of the caller's own follow. */
  async updateFollow(principal: Principal | null, organizerId: string, body: { notifyEmail?: boolean; notifyInApp?: boolean }) {
    const a = await this.access.actor(principal);
    const { rows } = await this.db.query<{
      id: string; slug: string; name: string; description: string; verification_status: string; follower_count: number;
      followed_at: Date; notify_email: boolean; notify_in_app: boolean;
    }>(
      `WITH f AS (
         UPDATE organizer_followers SET notify_email = COALESCE($3, notify_email), notify_in_app = COALESCE($4, notify_in_app)
          WHERE organizer_id = $1 AND user_id = $2 RETURNING organizer_id, followed_at, notify_email, notify_in_app)
       SELECT o.id, o.slug, o.name, o.description, o.verification_status, f.followed_at, f.notify_email, f.notify_in_app,
              (SELECT count(*)::int FROM organizer_followers x WHERE x.organizer_id = o.id) AS follower_count
         FROM f JOIN organizers o ON o.id = f.organizer_id`,
      [organizerId, a.userId, body.notifyEmail ?? null, body.notifyInApp ?? null]);
    const r = rows[0];
    if (!r) throw new AppError('NOT_FOUND', 'You do not follow this organizer.');
    return {
      // logoUrl: no logo URL builder exists yet (logos are S3 keys), so it is reported as absent rather than guessed.
      organizer: { id: r.id, slug: r.slug, name: r.name, description: r.description, logoUrl: null, verificationStatus: r.verification_status, followerCount: r.follower_count },
      followedAt: r.followed_at.toISOString(), notifyEmail: r.notify_email, notifyInApp: r.notify_in_app,
    };
  }
}
