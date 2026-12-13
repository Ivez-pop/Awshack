import { ROLES } from '@cep/types';
import type { Role } from '@cep/types';
import { setAccessToken } from '../api';
import { useAuth } from '../auth/auth-context';

/**
 * DEV ONLY (rendered when import.meta.env.DEV). Fakes a client-side session so every page can be
 * previewed. The API still rejects the fake token; this grants no real access.
 */
export function DevRolePreview() {
  const { session, setSession } = useAuth();
  return (
    <select
      aria-label="Preview as role (dev only)"
      value={session?.roles[0] ?? ''}
      onChange={(e) => {
        const role = e.target.value as Role | '';
        setAccessToken(null);
        setSession(role ? { userId: '00000000-0000-4000-8000-000000000000', displayName: `Preview ${role}`, roles: [role], accessToken: 'dev-preview' } : null);
      }}
    >
      <option value="">Preview as… (dev)</option>
      {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
    </select>
  );
}
