import type { EventItem } from './aws/store';

/** Things other modules report so Module 7 can tell people. Implemented by notifications/notifier.ts; a failing hook never fails the request. */
export type NotifyHook = (e:
  | { kind: 'registered'; event: EventItem; userId: string; status: 'confirmed' | 'waitlisted' }
  | { kind: 'promoted'; event: EventItem; userId: string }
  | { kind: 'event_updated'; event: EventItem; changes: string[] }
  | { kind: 'event_cancelled'; event: EventItem; reason: string }
  | { kind: 'event_published'; event: EventItem }
) => Promise<void>;

/** Runs a hook after the response-relevant work is done; errors are logged, not thrown. */
export async function safeNotify(hook: NotifyHook | undefined, e: Parameters<NotifyHook>[0]) {
  if (!hook) return;
  try { await hook(e); } catch (err) {
    const x = err as { name?: string; message?: string };
    console.error(JSON.stringify({ msg: 'notification hook failed', kind: e.kind, eventId: e.event.eventId, errorName: x.name, errorMessage: x.message }));
  }
}
