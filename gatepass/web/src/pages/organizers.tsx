import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, Card, EmptyState, ErrorState, Field, LoadingState } from '@cep/ui';
import { CreateOrganizerBody, OrganizerSchema, UpdateOrganizerBody } from '@contracts/modules/organizers/schemas';
import type { z } from 'zod';
import { api } from '../api';
import { organizersApi } from '../api/organizers';
import { useAsync } from '../api/use-async';
import type { AsyncState } from '../api/use-async';
import { useAuth } from '../auth/auth-context';
import { useForm } from '../forms';

const orgs = organizersApi(api);
type Organizer = z.infer<typeof OrganizerSchema>;

/** Renders loading/error, then `ok` for the loaded data. */
function Loaded<T>({ state, reload, children }: { state: AsyncState<T>; reload: () => void; children: (data: T) => ReactNode }) {
  if (state.status === 'loading') return <LoadingState />;
  if (state.status === 'error') return <ErrorState message={state.error.message} onRetry={reload} />;
  return <>{children(state.data)}</>;
}
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : 'Date to be announced');

export const VerifiedBadge = ({ status }: { status: Organizer['verificationStatus'] }) =>
  status === 'verified' ? <span className="cep-badge" title="Verified by an administrator">✔ Verified</span> : null;

function Logo({ o, size = 64 }: { o: Organizer; size?: number }) {
  return o.logoUrl ? <img src={o.logoUrl} alt={`${o.name} logo`} width={size} height={size} style={{ objectFit: 'cover', borderRadius: 8 }} /> : null;
}

export function OrganizersPage() {
  const [q, setQ] = useState('');
  const load = useCallback((signal: AbortSignal) => orgs.list(q, signal), [q]);
  const { state, reload } = useAsync(load);
  return (
    <div>
      <h1>Organizers</h1>
      <input type="search" aria-label="Search organizers" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      <Loaded state={state} reload={reload}>
        {(items) => items.length === 0 ? <EmptyState title="No organizers found" /> : (
          <ul style={{ listStyle: 'none', padding: 0 }}>
            {items.map((o) => (
              <li key={o.id} style={{ display: 'flex', gap: '.75rem', alignItems: 'center', padding: '.5rem 0' }}>
                <Logo o={o} size={40} />
                <Link to={`/organizers/${o.id}`}>{o.name}</Link> <VerifiedBadge status={o.verificationStatus} />
                <span>{o.followerCount} follower{o.followerCount === 1 ? '' : 's'}</span>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </div>
  );
}

export function OrganizerPublicPage() {
  const { organizerId = '' } = useParams();
  const { session } = useAuth();
  const load = useCallback(async (signal: AbortSignal) => {
    const [organizer, events, following] = await Promise.all([
      orgs.get(organizerId, signal), orgs.events(organizerId, signal), session ? orgs.following(signal) : Promise.resolve([]),
    ]);
    return { organizer, events, follow: following.find((f) => f.organizer.id === organizerId) ?? null };
  }, [organizerId, session]);
  const { state, reload } = useAsync(load);
  const [error, setError] = useState<string | null>(null);
  const act = (fn: () => Promise<unknown>) => async () => { setError(null); try { await fn(); reload(); } catch (e) { setError(e instanceof Error ? e.message : 'Request failed.'); } };
  return (
    <Loaded state={state} reload={reload}>
      {({ organizer: o, events, follow }) => (
        <div>
          <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
            <Logo o={o} size={96} />
            <div>
              <h1>{o.name} <VerifiedBadge status={o.verificationStatus} /></h1>
              <p>{o.followerCount} follower{o.followerCount === 1 ? '' : 's'}</p>
            </div>
          </div>
          <p>{o.description}</p>
          {session
            ? <Button onClick={act(() => (follow ? orgs.unfollow(o.id) : orgs.follow(o.id)))}>{follow ? 'Unfollow' : 'Follow'}</Button>
            : <p><Link to="/login">Sign in</Link> to follow this organizer.</p>}
          {error && <ErrorState title="Could not update follow" message={error} />}
          <Card title="Upcoming events">
            {events.upcoming.length === 0 ? <EmptyState title="No upcoming events" /> : <ul>{events.upcoming.map((e) => <li key={e.id}><strong>{e.title}</strong> · {when(e.startsAt)}{e.venueName ? ` · ${e.venueName}` : ''}</li>)}</ul>}
          </Card>
          <Card title="Past events">
            {events.past.length === 0 ? <EmptyState title="No past events" /> : <ul>{events.past.map((e) => <li key={e.id}><strong>{e.title}</strong> · {when(e.startsAt)}</li>)}</ul>}
          </Card>
        </div>
      )}
    </Loaded>
  );
}

export function MyOrganizersPage() {
  const load = useCallback((signal: AbortSignal) => orgs.mine(signal), []);
  const { state, reload } = useAsync(load);
  const { errors, submitError, pending, submit } = useForm(CreateOrganizerBody, async (body) => { await orgs.create(body); reload(); });
  return (
    <div>
      <h1>My organizer profiles</h1>
      <Loaded state={state} reload={reload}>{(items) => items.map((o) => <ProfileEditor key={o.id} organizer={o} reload={reload} />)}</Loaded>
      <Card title="Create a profile">
        <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
          <Field label="Name" name="name" error={errors.name} />
          <Field label="Slug (lowercase letters, digits, dashes)" name="slug" error={errors.slug} />
          <label>Description <textarea name="description" rows={3} /></label>
          {errors.description && <p role="alert" className="cep-error-text">{errors.description}</p>}
          {submitError && <ErrorState title="Could not create profile" message={submitError} />}
          <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Create profile'}</Button>
        </form>
      </Card>
    </div>
  );
}

function ProfileEditor({ organizer: o, reload }: { organizer: Organizer; reload: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const { errors, submitError, pending, submit } = useForm(UpdateOrganizerBody, async (body) => { await orgs.update(o.id, body); setNote('Saved.'); reload(); });
  const run = (fn: () => Promise<unknown>, done: string) => async () => { setNote(null); try { await fn(); setNote(done); reload(); } catch (e) { setNote(e instanceof Error ? e.message : 'Request failed.'); } };
  return (
    <Card title={o.name}>
      <p><Link to={`/organizers/${o.id}`}>Public page</Link> · <VerifiedBadge status={o.verificationStatus} /> {o.verificationStatus !== 'verified' && <em>({o.verificationStatus})</em>}</p>
      <Logo o={o} size={96} />
      <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
        <Field label="Name" name="name" defaultValue={o.name} error={errors.name} />
        <label>Description <textarea name="description" rows={3} defaultValue={o.description} /></label>
        {errors.description && <p role="alert" className="cep-error-text">{errors.description}</p>}
        {submitError && <ErrorState title="Could not save" message={submitError} />}
        <Button type="submit" disabled={pending}>Save</Button>
      </form>
      <label>Logo (PNG or JPEG, up to 2 MB){' '}
        <input type="file" accept="image/png,image/jpeg" onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(() => orgs.uploadLogo(o.id, f), 'Logo updated.')(); }} />
      </label>
      {(o.verificationStatus === 'unverified' || o.verificationStatus === 'rejected') &&
        <Button variant="ghost" onClick={run(() => orgs.requestVerification(o.id), 'Verification requested.')}>Request verification</Button>}
      {note && <p role="status">{note}</p>}
      <Followers organizerId={o.id} />
    </Card>
  );
}

function Followers({ organizerId }: { organizerId: string }) {
  const load = useCallback(async (signal: AbortSignal) => ({ list: await orgs.followers(organizerId, signal), stats: await orgs.followerStats(organizerId, signal) }), [organizerId]);
  const { state, reload } = useAsync(load);
  return (
    <Loaded state={state} reload={reload}>
      {({ list, stats }) => (
        <div>
          <h3>Followers ({stats.total})</h3>
          <p>+{stats.gainedLast30Days} / −{stats.lostLast30Days} in the last 30 days</p>
          {list.length === 0 ? <EmptyState title="No followers yet" /> : <ul>{list.map((f) => <li key={f.userId}>{f.displayName} · since {new Date(f.followedAt).toLocaleDateString()}</li>)}</ul>}
        </div>
      )}
    </Loaded>
  );
}

export function FollowingPage() {
  const load = useCallback((signal: AbortSignal) => orgs.following(signal), []);
  const { state, reload } = useAsync(load);
  const [error, setError] = useState<string | null>(null);
  const act = (fn: () => Promise<unknown>) => async () => { setError(null); try { await fn(); reload(); } catch (e) { setError(e instanceof Error ? e.message : 'Request failed.'); } };
  return (
    <div>
      <h1>Following</h1>
      {error && <ErrorState message={error} />}
      <Loaded state={state} reload={reload}>
        {(items) => items.length === 0 ? <EmptyState title="You are not following anyone yet" hint="Find organizers on the Organizers page." /> : (
          <ul style={{ listStyle: 'none', padding: 0 }}>
            {items.map((f) => (
              <li key={f.organizer.id} style={{ padding: '.5rem 0' }}>
                <Link to={`/organizers/${f.organizer.id}`}>{f.organizer.name}</Link> <VerifiedBadge status={f.organizer.verificationStatus} />
                <label style={{ marginLeft: '1rem' }}><input type="checkbox" checked={f.notifyEmail} onChange={act(() => orgs.setPreferences(f.organizer.id, { notifyEmail: !f.notifyEmail }))} /> Email</label>
                <label style={{ marginLeft: '1rem' }}><input type="checkbox" checked={f.notifyInApp} onChange={act(() => orgs.setPreferences(f.organizer.id, { notifyInApp: !f.notifyInApp }))} /> In-app</label>
                <Button variant="ghost" onClick={act(() => orgs.unfollow(f.organizer.id))}>Unfollow</Button>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </div>
  );
}
