import { Link, Outlet } from 'react-router-dom';
import { setAccessToken } from '../api';
import { signOut } from '../auth/cognito';
import { useAuth } from '../auth/auth-context';
import { appRoutes } from '../routes';
import { env } from '../env';
import { recentEvents } from '../recent-events';

export function AppLayout() {
  const { session, setSession, hasAnyRole } = useAuth();
  const items = appRoutes.filter((r) => r.nav && !r.path.includes(':') && (r.access === 'public' || (!!session && (r.access === 'any' || hasAnyRole(r.access)))));
  return (
    <>
      <header style={{ display: 'flex', gap: '1rem', padding: '.75rem 1rem', borderBottom: '1px solid var(--cep-border)', alignItems: 'center', flexWrap: 'wrap' }}>
        <strong>{env.platformName}</strong>
        <nav aria-label="Primary" style={{ display: 'flex', gap: '1rem', flex: 1, flexWrap: 'wrap' }}>
          {items.map((r) => <Link key={r.path} to={r.path}>{r.nav}</Link>)}
          {session && hasAnyRole(['organizer', 'admin']) && recentEvents().map((e) => <Link key={e.id} to={`/organizer/events/${e.id}`}>{e.title}</Link>)}
        </nav>
        {session
          ? <button type="button" onClick={() => { void signOut(session.accessToken); setAccessToken(null); setSession(null); }}>Sign out ({session.displayName})</button>
          : <Link to="/login">Sign in</Link>}
      </header>
      <main style={{ maxWidth: 960, margin: '0 auto', padding: '1rem' }}><Outlet /></main>
    </>
  );
}
