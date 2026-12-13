import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import type { z } from 'zod';
import { Card, EmptyState, ErrorState, LoadingState } from '@cep/ui';
import type { EventSchema } from '@contracts/modules/events/schemas';
import { api } from '../api';
import { eventsApi } from '../api/events';
import { useAsync } from '../api/use-async';

const events = eventsApi(api);
type EventView = z.infer<typeof EventSchema>;

export const when = (e: Pick<EventView, 'startsAt' | 'endsAt'>) =>
  e.startsAt ? `${new Date(e.startsAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${e.endsAt ? ` – ${new Date(e.endsAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : ''}` : 'Date to be announced';

function EventCard({ e, to }: { e: EventView; to: string }) {
  return (
    <Card>
      {e.posterUrl && <img src={e.posterUrl} alt="" loading="lazy" />}
      <p className="cep-eyebrow">{e.category}{e.status !== 'published' ? ` · ${e.status.replace('_', ' ')}` : ''}</p>
      <h2><Link to={to}>{e.title}</Link></h2>
      <p>{when(e)}{e.venueName ? ` · ${e.venueName}` : ''}</p>
    </Card>
  );
}

/** Public event discovery: search and filter published events. */
export function DiscoverPage() {
  const [filters, setFilters] = useState<{ q?: string; category?: string; registrationOpen?: boolean }>({});
  const load = useCallback((signal: AbortSignal) => events.list({ ...filters, limit: 100 }, signal), [filters]);
  const { state, reload } = useAsync(load);
  return (
    <div>
      <h1>Upcoming events</h1>
      <form role="search" className="cep-filters" onSubmit={(ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        const text = (k: string) => String(f.get(k) ?? '').trim() || undefined;
        setFilters({ q: text('q'), category: text('category'), registrationOpen: f.get('open') ? true : undefined });
      }}>
        <input name="q" type="search" placeholder="Search events" aria-label="Search events" />
        <input name="category" placeholder="Category" aria-label="Category" />
        <label><input type="checkbox" name="open" /> Registration open</label>
        <button type="submit">Search</button>
      </form>
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load events" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No events found" hint="Try another search, or check back soon." />}
      {state.status === 'success' && <div className="cep-grid">{state.data.map((e) => <EventCard key={e.id} e={e} to={`/events/${e.id}`} />)}</div>}
    </div>
  );
}

/** Every event the organiser can manage, in any status. */
export function MyEventsPage() {
  const load = useCallback((signal: AbortSignal) => events.listManaged(signal), []);
  const { state, reload } = useAsync(load);
  return (
    <div>
      <h1>My events</h1>
      <p><Link className="cep-btn cep-btn-primary" to="/organizer/events/new">New event</Link></p>
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load your events" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No events yet" hint="Create your first event to get started." />}
      {state.status === 'success' && <div className="cep-grid">{state.data.map((e) => <EventCard key={e.id} e={e} to={`/organizer/events/${e.id}`} />)}</div>}
    </div>
  );
}
