import { useCallback } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, Card, EmptyState, ErrorState, Field, LoadingState } from '@cep/ui';
import { events } from '@cep/validation';
import { api, ApiError } from '../api';
import { useAsync } from '../api/use-async';
import { useForm } from '../forms';
import { PlannedPage } from '../components/PlannedPage';
import { z } from 'zod';

const Page = z.array(events.EventSchema);

export function EventDiscoveryPage() {
  const load = useCallback((signal: AbortSignal) => api.request('GET', '/v1/events', { query: { limit: 25 }, schema: Page, signal }), []);
  const { state, reload } = useAsync(load);
  return (
    <div>
      <h1>Discover events</h1>
      {state.status === 'loading' && <LoadingState label="Loading events…" />}
      {state.status === 'error' && (
        <ErrorState
          title={state.error instanceof ApiError && state.error.notImplemented ? 'Not implemented yet' : 'Could not load events'}
          message={state.error.message}
          onRetry={reload}
        />
      )}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No events match" hint="Try different filters." />}
      {state.status === 'success' && state.data.map((e) => (
        <Card key={e.id} title={e.title}><Link to={`/events/${e.id}`}>View details</Link></Card>
      ))}
    </div>
  );
}

export function EventDetailsPage() {
  const { eventId } = useParams();
  return <PlannedPage title="Event details" module="events" endpoints={[`GET /v1/events/${eventId}`, 'POST /v1/events/{eventId}/registrations', 'GET /v1/events/{eventId}/announcements']} />;
}

export function EventCreatePage() {
  const { errors, submitError, pending, submit } = useForm(events.CreateEventBody, async (body) => {
    await api.request('POST', '/v1/events', { body, schema: events.EventSchema });
  });
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
      <h1>Create event</h1>
      <p><Link to="/organizer/poster">Start from a poster instead</Link></p>
      <Field label="Title" name="title" error={errors.title} />
      <Field label="Category" name="category" error={errors.category} />
      <Field label="Venue" name="venueName" error={errors.venueName} />
      {submitError && <ErrorState title="Could not create event" message={submitError} />}
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Create draft'}</Button>
    </form>
  );
}
