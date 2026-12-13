import { Link, Outlet } from 'react-router-dom';
import { setAccessToken } from '../api';
import { signOut } from '../auth/cognito';
import { useAuth } from '../auth/auth-context';
import { appRoutes } from '../routes';
import { env } from '../env';

export function AppLayout() {
  const { session, setSession, hasAnyRole } = useAuth();
  const items = appRoutes.filter((r) => r.nav && !r.path.includes(':') && (r.access === 'public' || (!!session && (r.access === 'any' || hasAnyRole(r.access)))));
  return (
    <>
      <header className="cep-header">
        <Link className="cep-brand" to="/events">{env.platformName}</Link>
        <nav aria-label="Primary" className="cep-nav">
          {items.map((r) => <Link key={r.path} to={r.path}>{r.nav}</Link>)}
        </nav>
        {session
          ? <button type="button" onClick={() => { void signOut(session.accessToken); setAccessToken(null); setSession(null); }}>Sign out ({session.displayName})</button>
          : <Link to="/login">Sign in</Link>}
      </header>
      <main className="cep-main"><Outlet /></main>
    </>
  );
}
