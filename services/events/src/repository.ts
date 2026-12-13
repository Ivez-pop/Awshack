import type { events } from '@cep/validation';
import type { z } from 'zod';

type Event = z.infer<typeof events.EventSchema>;

export interface EventRepository {
  create(organizerId: string, createdBy: string, input: z.infer<typeof events.CreateEventBody>): Promise<Event>;
  findById(id: string): Promise<Event | null>;
  search(q: z.infer<typeof events.ListEventsQuery>): Promise<{ items: Event[]; nextCursor: string | null }>;
  /** Fails with a conflict when `expectedVersion` is stale. */
  update(id: string, expectedVersion: number, patch: z.infer<typeof events.UpdateEventBody>): Promise<Event>;
  transition(id: string, from: Event['status'], to: Event['status']): Promise<Event>;
  /** Authority for event ownership: true when userId is a member of the event's organizer. */
  canManage(eventId: string, userId: string): Promise<boolean>;
}
