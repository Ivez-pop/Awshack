// The deployed API has no "list my events" endpoint yet, so this browser remembers the events it created. A convenience only.
export interface RecentEvent { id: string; title: string }
const KEY = 'cep.recentEvents';

export function recentEvents(): RecentEvent[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as RecentEvent[]; } catch { return []; }
}
export function rememberEvent(e: RecentEvent) {
  try { localStorage.setItem(KEY, JSON.stringify([e, ...recentEvents().filter((x) => x.id !== e.id)].slice(0, 20))); } catch { /* storage unavailable */ }
}
