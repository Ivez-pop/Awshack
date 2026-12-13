import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import type { Role } from '@contracts/shared/types';
import { AuthProvider } from '../src/auth/auth-context';
import type { Session } from '../src/auth/auth-context';
import { ProtectedRoute } from '../src/auth/ProtectedRoute';

const session = (roles: Role[]): Session => ({ userId: 'u1', displayName: 'Test', roles, accessToken: 't' });

function renderAt(initial: Session | null, roles?: Role[]) {
  return render(
    <AuthProvider initial={initial}>
      <MemoryRouter initialEntries={['/secret']}>
        <Routes>
          <Route path="/secret" element={<ProtectedRoute roles={roles}>secret content</ProtectedRoute>} />
          <Route path="/login" element={<div>login page</div>} />
          <Route path="/forbidden" element={<div>forbidden page</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('ProtectedRoute', () => {
  afterEach(cleanup);
  it('redirects anonymous users to login', () => {
    renderAt(null, ['organizer']);
    expect(screen.getByText('login page')).toBeTruthy();
  });
  it('redirects signed-in users without the role to forbidden', () => {
    renderAt(session(['student']), ['organizer']);
    expect(screen.getByText('forbidden page')).toBeTruthy();
  });
  it('allows a user holding any one of several roles', () => {
    renderAt(session(['student', 'volunteer']), ['organizer', 'volunteer']);
    expect(screen.getByText('secret content')).toBeTruthy();
  });
  it('allows any signed-in user when no roles are required', () => {
    renderAt(session(['faculty']));
    expect(screen.getByText('secret content')).toBeTruthy();
  });
});
