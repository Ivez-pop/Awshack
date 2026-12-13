import { Link, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/auth-context';
import { appRoutes } from '../routes';
import { env } from '../env';
import { DevRolePreview } from '../components/DevRolePreview';

export function AppLayout() {
  const { session, hasAnyRole } = useAuth();
  const items = appRoutes.filter((r) => r.nav && !r.path.includes(':') && (r.access === 'public' || (!!session && (r.access === 'any' || hasAnyRole(r.access)))));
  return (
    <>
      <header style={{ display: 'flex', gap: '1rem', padding: '.75rem 1rem', borderBottom: '1px solid var(--cep-border)', alignItems: 'center' }}>
        <strong>{env.platformName}</strong>
        <nav aria-label="Primary" style={{ display: 'flex', gap: '1rem', flex: 1 }}>
          {items.map((r) => <Link key={r.path} to={r.path}>{r.nav}</Link>)}
        </nav>
        {!session && <Link to="/login">Sign in</Link>}
        {env.isDev && <DevRolePreview />}
      </header>
      <main style={{ maxWidth: 960, margin: '0 auto', padding: '1rem' }}><Outlet /></main>
    </>
  );
}
