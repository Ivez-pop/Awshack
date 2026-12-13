import { describe, expect, it } from 'vitest';
import { EVENT_STATUSES } from '../../../src/shared/types';
import * as events from '../../../src/modules/events/schemas';
import { EVENT_TRANSITIONS } from '../../../src/modules/events/service';

describe('event lifecycle table', () => {
  it('covers every status and only references known statuses', () => {
    expect(Object.keys(EVENT_TRANSITIONS).sort()).toEqual([...EVENT_STATUSES].sort());
    for (const targets of Object.values(EVENT_TRANSITIONS)) for (const t of targets) expect(EVENT_STATUSES).toContain(t);
  });
  it('cannot publish without approval and cannot leave a terminal state', () => {
    expect(EVENT_TRANSITIONS.draft).not.toContain('published');
    expect(EVENT_TRANSITIONS.pending_approval).not.toContain('published');
    expect(EVENT_TRANSITIONS.cancelled).toEqual([]);
    expect(EVENT_TRANSITIONS.completed).toEqual([]);
  });
});

describe('event contracts', () => {
  it('rejects registration closing before it opens', () => {
    const r = events.CreateEventBody.safeParse({
      title: 'Hack Night', category: 'tech',
      registrationOpensAt: '2026-03-02T10:00:00Z', registrationClosesAt: '2026-03-01T10:00:00Z',
    });
    expect(r.success).toBe(false);
  });
  it('rejects schedule items that end before they start', () => {
    expect(events.ScheduleItemInput.safeParse({ title: 'Talk', startsAt: '2026-03-02T10:00:00Z', endsAt: '2026-03-02T09:00:00Z' }).success).toBe(false);
  });
  it('updates require expectedVersion', () => {
    expect(events.UpdateEventBody.safeParse({ title: 'New title' }).success).toBe(false);
    expect(events.UpdateEventBody.safeParse({ title: 'New title', expectedVersion: 3 }).success).toBe(true);
  });
});
