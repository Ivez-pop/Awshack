import type { Principal } from '../types';
import type { OwnershipResolver } from '../../middleware/auth';
import type { GateFlowStore } from './store';

/**
 * Event ownership = the event's `ownerSub` equals the verified token's `sub`. Gates resolve through their event.
 * Resources this deployment does not model (registrations, tickets, extractions ...) are denied, never allowed by default.
 */
export function createOwnershipResolver(store: GateFlowStore): OwnershipResolver {
  return {
    async canManage(principal: Principal, resource: string, id: string) {
      if (principal.kind !== 'user') return false;
      if (resource === 'organizer') return id === principal.userId; // an organizer is its owner's Cognito sub in this deployment
      let eventId: string | null;
      if (resource === 'event') eventId = id;
      else if (resource === 'gate') eventId = await store.getGateEventId(id);
      else if (resource === 'conflict') eventId = await store.getConflictEventId(id);
      else if (resource === 'ticket') eventId = await store.getTicketEventId(id);
      else return false;
      if (!eventId) return false;
      return (await store.getEvent(eventId))?.ownerSub === principal.userId;
    },
  };
}
