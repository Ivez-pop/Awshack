import type { Db } from '../../database/types';
import { AppError } from '../../shared';
import { EventAccess, type Actor } from '../../shared/event-access';
import type { Principal } from '../../shared/types';

export interface Membership {
  eventId: string;
  eventStatus: string;
  /** Organizer member of the event's organizer (with the organizer role), or admin. */
  manager: boolean;
  /** Has a confirmed registration. */
  registrant: boolean;
  /** May read the event's rooms: managers, assigned faculty, registrants. */
  reader: boolean;
}

export type Need = 'read' | 'participate' | 'manage';

/** Tables whose rows belong to exactly one event; used to resolve an item id to its event before any check. */
const OWNED = {
  announcement: 'SELECT event_id FROM event_announcements WHERE id = $1 AND deleted_at IS NULL',
  message: 'SELECT event_id FROM chat_messages WHERE id = $1',
  question: "SELECT event_id FROM event_questions WHERE id = $1 AND status <> 'deleted'",
  poll: 'SELECT event_id FROM polls WHERE id = $1',
} as const;

/**
 * Who may do what in an event's communication. Decided from the database on every call, never from the request.
 * Callers outside the event get NOT_FOUND (ids of other events are not confirmed); readers lacking a permission get FORBIDDEN.
 * Volunteers have no communication rights of their own: they act as registrants only when registered.
 */
export class CommsAccess {
  readonly events: EventAccess;
  constructor(private readonly db: Db) { this.events = new EventAccess(db); }

  actor(principal: Principal | null): Promise<Actor> { return this.events.actor(principal); }

  async membership(a: Actor, eventId: string): Promise<Membership | null> {
    const { rows } = await this.db.query<{ status: string; managed: boolean; assigned: boolean; registered: boolean }>(
      `SELECT e.status,
              EXISTS (SELECT 1 FROM organizer_members om WHERE om.organizer_id = e.organizer_id AND om.user_id = $2) AS managed,
              EXISTS (SELECT 1 FROM event_faculty f WHERE f.event_id = e.id AND f.user_id = $2) AS assigned,
              EXISTS (SELECT 1 FROM registrations r WHERE r.event_id = e.id AND r.user_id = $2 AND r.status = 'confirmed') AS registered
         FROM events e WHERE e.id = $1`, [eventId, a.userId]);
    const r = rows[0];
    if (!r) return null;
    const manager = a.isAdmin || (a.roles.includes('organizer') && r.managed);
    const faculty = a.roles.includes('faculty') && r.assigned;
    return { eventId, eventStatus: r.status, manager, registrant: r.registered, reader: manager || faculty || r.registered };
  }

  async require(a: Actor, eventId: string, need: Need): Promise<Membership> {
    const m = await this.membership(a, eventId);
    if (!m?.reader) throw new AppError('NOT_FOUND', 'Event not found.');
    if (need === 'manage' && !m.manager) throw new AppError('FORBIDDEN', 'Only the event\'s organizers can do this.');
    if (need === 'participate' && !m.manager && !m.registrant) throw new AppError('FORBIDDEN', 'Only registered participants can do this.');
    return m;
  }

  /** Resolves an announcement/message/question/poll to its event and checks the caller there. */
  async requireItem(a: Actor, kind: keyof typeof OWNED, id: string, need: Need): Promise<Membership> {
    const { rows } = await this.db.query<{ event_id: string }>(OWNED[kind], [id]);
    if (!rows[0]) throw new AppError('NOT_FOUND', 'Not found.');
    try {
      return await this.require(a, rows[0].event_id, need);
    } catch (e) {
      // Do not reveal that the item exists in an event the caller cannot see.
      if (e instanceof AppError && e.code === 'NOT_FOUND') throw new AppError('NOT_FOUND', 'Not found.');
      throw e;
    }
  }
}
