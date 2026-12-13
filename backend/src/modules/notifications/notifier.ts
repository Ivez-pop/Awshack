import type { Category, NotificationStore, Preference } from '../../shared/aws/notifications';
import type { EventItem, GateFlowStore } from '../../shared/aws/store';
import type { RegistrationStore } from '../../shared/aws/registrations';
import type { UserDirectory } from '../../shared/aws/user-directory';
import type { NotifyHook } from '../../shared/notify';

export interface NoticeMailer { sendNotice(i: { to: string; subject: string; text: string }): Promise<void> }
/** Followers of an organizer with their per-follow channel choices (organizer module). */
export type FollowersOf = (organizerId: string) => Promise<{ userId: string; notifyEmail: boolean; notifyInApp: boolean }[]>;

/** Email is on by default only where missing it costs the attendee: changes to an event they hold a seat for, and announcements. */
const EMAIL_DEFAULT: ReadonlySet<Category> = new Set(['event_update', 'announcement']);
export const enabled = (prefs: Preference[] | null, category: Category, channel: 'email' | 'in_app') =>
  prefs?.find((p) => p.category === category && p.channel === channel)?.enabled ?? (channel === 'in_app' || EMAIL_DEFAULT.has(category));

export interface NotifierDeps {
  store: NotificationStore;
  events: Pick<GateFlowStore, 'listTickets'>;
  registrations: Pick<RegistrationStore, 'listForEvent'>;
  users: Pick<UserDirectory, 'lookup'>;
  mailer?: NoticeMailer;
  followers?: FollowersOf;
  now?: () => Date;
}

const BATCH = 10;

/** Fans a notice out to users: in-app rows in one batch, emails in small parallel batches, each channel by preference. */
export class Notifier {
  constructor(private readonly d: NotifierDeps) {}
  private now() { return (this.d.now ?? (() => new Date()))().toISOString(); }

  async send(userIds: string[], n: { category: Category; title: string; body: string; eventId: string | null }, override?: Map<string, { email: boolean; inApp: boolean }>) {
    const ids = [...new Set(userIds)];
    const prefs = new Map(await Promise.all(ids.map(async (u) => [u, await this.d.store.getPreferences(u)] as const)));
    // a per-follow choice decides for that organizer; an explicit global preference for the category can still switch it off
    const want = (u: string, ch: 'email' | 'in_app') => {
      const o = override?.get(u);
      if (!o) return enabled(prefs.get(u) ?? null, n.category, ch);
      const explicit = prefs.get(u)?.find((p) => p.category === n.category && p.channel === ch);
      return (ch === 'email' ? o.email : o.inApp) && (explicit?.enabled ?? true);
    };
    const at = this.now();
    await this.d.store.addNotifications(ids.filter((u) => want(u, 'in_app')).map((userId) => ({ userId, category: n.category, title: n.title, body: n.body, eventId: n.eventId, createdAt: at })));
    if (this.d.mailer) await this.email(ids.filter((u) => want(u, 'email')), n);
  }

  /** shortcut: emails go out inside the request, BATCH at a time. Move to a queue (SQS) before events reach thousands of registrants. */
  async email(userIds: string[], n: { title: string; body: string }, extraAddresses: string[] = []) {
    if (!this.d.mailer) return;
    const addresses = [...extraAddresses];
    for (const u of userIds) { try { addresses.push((await this.d.users.lookup(u)).email); } catch { /* user gone: skip */ } }
    const unique = [...new Set(addresses)];
    for (let i = 0; i < unique.length; i += BATCH) {
      await Promise.all(unique.slice(i, i + BATCH).map((to) => this.d.mailer!.sendNotice({ to, subject: n.title, text: n.body }).catch((e: Error) => {
        console.error(JSON.stringify({ msg: 'notice email failed', errorName: e.name, errorMessage: e.message }));
      })));
    }
  }

  /** Confirmed and waitlisted self-registrations, plus the emails of CSV-imported ticket holders (they have no account to notify in-app). */
  async audience(event: EventItem) {
    const [regs, tickets] = await Promise.all([this.d.registrations.listForEvent(event.eventId), this.d.events.listTickets(event.eventId)]);
    return {
      userIds: regs.filter((r) => r.status !== 'cancelled').map((r) => r.userId),
      importedEmails: tickets.filter((t) => !t.userId && !t.revoked).map((t) => t.email),
    };
  }

  /** The hook other modules call (see shared/notify.ts). */
  hook: NotifyHook = async (e) => {
    const ev = e.event;
    switch (e.kind) {
      case 'registered':
        return this.send([e.userId], e.status === 'confirmed'
          ? { category: 'registration', title: `You're registered: ${ev.title}`, body: 'Your ticket is in My tickets and on its way by email.', eventId: ev.eventId }
          : { category: 'registration', title: `Waitlisted: ${ev.title}`, body: 'The event is full. You will get a ticket automatically if a seat opens.', eventId: ev.eventId });
      case 'promoted':
        return this.send([e.userId], { category: 'registration', title: `A seat opened: ${ev.title}`, body: 'You moved off the waitlist. Your ticket is in My tickets.', eventId: ev.eventId });
      case 'event_updated': {
        const a = await this.audience(ev);
        const n = { category: 'event_update' as const, title: `Updated: ${ev.title}`, body: `The organiser changed the ${e.changes.join(', ')}. Check the event page for details.`, eventId: ev.eventId };
        await this.send(a.userIds, n);
        return this.email([], n, a.importedEmails);
      }
      case 'event_cancelled': {
        const a = await this.audience(ev);
        const n = { category: 'event_update' as const, title: `Cancelled: ${ev.title}`, body: `This event was cancelled. Reason: ${e.reason}. Your ticket is no longer valid.`, eventId: ev.eventId };
        await this.send(a.userIds, n);
        return this.email([], n, a.importedEmails);
      }
      case 'event_published': {
        if (!ev.organizerId || !this.d.followers) return;
        const f = await this.d.followers(ev.organizerId);
        return this.send(f.map((x) => x.userId), { category: 'organizer_followed', title: `New event: ${ev.title}`, body: 'An organizer you follow published a new event.', eventId: ev.eventId },
          new Map(f.map((x) => [x.userId, { email: x.notifyEmail, inApp: x.notifyInApp }])));
      }
    }
  };
}
