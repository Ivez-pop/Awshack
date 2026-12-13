import type { Db } from '../database/types';

/**
 * Transactional outbox: call with the transaction that makes the business change, so the event exists exactly when the
 * change committed. Consumers (notifications worker; later an EventBridge relay) read outbox_events.
 */
export const emitDomainEvent = <E extends { type: string }>(db: Db, aggregateId: string, event: E) =>
  db.query('INSERT INTO outbox_events (type, aggregate_id, payload) VALUES ($1, $2, $3::jsonb)', [event.type, aggregateId, JSON.stringify(event)]);
