import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { Role } from '@contracts/shared/types';
import { useAuth } from './auth-context';

/**
 * UI-level gate only: it hides pages. The API enforces authorization; never rely on this for security.
 * `roles` omitted means any signed-in user.
 */
export function ProtectedRoute({ roles, children }: { roles?: readonly Role[]; children: ReactNode }) {
  const { session, hasAnyRole } = useAuth();
  const location = useLocation();
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (roles && !hasAnyRole(roles)) return <Navigate to="/forbidden" replace />;
  return <>{children}</>;
}
