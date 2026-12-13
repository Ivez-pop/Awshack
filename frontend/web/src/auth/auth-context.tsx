import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Role } from '@contracts/shared/types';

export interface Session {
  userId: string;
  displayName: string;
  roles: readonly Role[];
  accessToken: string;
}

interface AuthState {
  session: Session | null;
  /** Called by the login flow once the API returns tokens. */
  setSession: (s: Session | null) => void;
  hasAnyRole: (roles: readonly Role[]) => boolean;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children, initial = null }: { children: ReactNode; initial?: Session | null }) {
  const [session, setSession] = useState<Session | null>(initial);
  const value = useMemo<AuthState>(() => ({
    session,
    setSession,
    hasAnyRole: (roles) => !!session && session.roles.some((r) => roles.includes(r)),
  }), [session]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
  return v;
}
