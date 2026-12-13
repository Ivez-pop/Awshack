import type { EVENT_STATUSES } from '../../shared/types';

type Status = (typeof EVENT_STATUSES)[number];

/** Allowed lifecycle transitions. The service must enforce this table; the DB only checks the value set. */
export const EVENT_TRANSITIONS: Readonly<Record<Status, readonly Status[]>> = {
  draft: ['pending_approval'],
  pending_approval: ['approved', 'rejected', 'draft'],
  approved: ['published', 'draft'],
  rejected: ['draft'],
  published: ['cancelled', 'completed'],
  cancelled: [],
  completed: [],
};

export interface EventService {
  submitForApproval(actorId: string, eventId: string): Promise<void>;
  publish(actorId: string, eventId: string): Promise<void>;
  cancel(actorId: string, eventId: string, reason: string): Promise<void>;
  applyConfirmedPosterFields(eventId: string, expectedVersion: number, fields: Record<string, unknown>): Promise<void>;
}

/** Emitted via the outbox; notifications (07) and event-assistant (08) subscribe. */
export type EventDomainEvent =
  | { type: 'event.published'; eventId: string; version: number }
  /** postponed: set when the new start is later than the old one (notifications word it as a postponement). */
  | { type: 'event.updated'; eventId: string; version: number; changedFields: string[]; postponed?: boolean }
  | { type: 'event.cancelled'; eventId: string; reason: string };
