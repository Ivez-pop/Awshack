import type { Db } from '../database/types';
import { AppError } from './errors';
import type { Principal, Role } from './types';

/** The caller as the database knows them. `userId` is users.id, not the identity provider's subject. */
export interface Actor { userId: string; roles: readonly Role[]; isAdmin: boolean }
export type EventAudience = 'organizer' | 'faculty' | 'admin';

/**
 * Resource-level authorization for event data (analytics, communication). Roles come from the verified token; what an actor may see is decided here
 * from the database (organizer membership, faculty assignment), never from the request.
 * Anything the caller may not see answers NOT_FOUND, so the API does not reveal which event ids exist.
 */
export class EventAccess {
  constructor(private readonly db: Db) {}

  async actor(principal: Principal | null): Promise<Actor> {
    if (principal?.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.');
    const { rows } = await this.db.query<{ id: string; status: string }>('SELECT id, status FROM users WHERE external_subject = $1', [principal.userId]);
    const u = rows[0];
    if (!u) throw new AppError('FORBIDDEN', 'No platform profile exists for this account.');
    if (u.status !== 'active') throw new AppError('FORBIDDEN', 'This account is not active.');
    return { userId: u.id, roles: principal.roles, isAdmin: principal.roles.includes('admin') };
  }

  /** A user manages an event iff they are a member of the event's organizer (docs/database/DATABASE_DESIGN.md). */
  async managedEventIds(a: Actor): Promise<string[]> {
    const { rows } = await this.db.query<{ id: string }>(
      'SELECT e.id FROM events e JOIN organizer_members om ON om.organizer_id = e.organizer_id WHERE om.user_id = $1', [a.userId]);
    return rows.map((r) => r.id);
  }

  async assignedEventIds(a: Actor): Promise<string[]> {
    const { rows } = await this.db.query<{ event_id: string }>('SELECT event_id FROM event_faculty WHERE user_id = $1', [a.userId]);
    return rows.map((r) => r.event_id);
  }

  /** Throws NOT_FOUND unless the actor may read analytics for this event in one of the permitted capacities. */
  async assertEvent(a: Actor, eventId: string, allow: readonly EventAudience[]): Promise<void> {
    const { rows } = await this.db.query<{ exists: boolean; managed: boolean; assigned: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM events WHERE id = $1) AS exists,
              EXISTS (SELECT 1 FROM events e JOIN organizer_members om ON om.organizer_id = e.organizer_id
                       WHERE e.id = $1 AND om.user_id = $2) AS managed,
              EXISTS (SELECT 1 FROM event_faculty f WHERE f.event_id = $1 AND f.user_id = $2) AS assigned`,
      [eventId, a.userId]);
    const r = rows[0]!;
    const ok = r.exists && (
      (allow.includes('admin') && a.isAdmin)
      || (allow.includes('organizer') && a.roles.includes('organizer') && r.managed)
      || (allow.includes('faculty') && a.roles.includes('faculty') && r.assigned));
    if (!ok) throw new AppError('NOT_FOUND', 'Event not found.');
  }

  /** Which of the actor's events a multi-event report covers: `null` means every event (admin only). */
  async eventScope(a: Actor, requested: string | undefined, allow: readonly EventAudience[]): Promise<string[] | null> {
    if (requested) { await this.assertEvent(a, requested, allow); return [requested]; }
    if (allow.includes('admin') && a.isAdmin) return null;
    const ids = new Set<string>();
    if (allow.includes('organizer') && a.roles.includes('organizer')) (await this.managedEventIds(a)).forEach((i) => ids.add(i));
    if (allow.includes('faculty') && a.roles.includes('faculty')) (await this.assignedEventIds(a)).forEach((i) => ids.add(i));
    return [...ids];
  }

  async assertOrganizer(a: Actor, organizerId: string): Promise<void> {
    const { rows } = await this.db.query<{ ok: boolean }>(
      `SELECT (EXISTS (SELECT 1 FROM organizers WHERE id = $1)
               AND ($3::boolean OR EXISTS (SELECT 1 FROM organizer_members WHERE organizer_id = $1 AND user_id = $2))) AS ok`,
      [organizerId, a.userId, a.isAdmin]);
    if (!rows[0]?.ok) throw new AppError('NOT_FOUND', 'Organizer not found.');
  }
}
