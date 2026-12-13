import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../src/auth/auth-context';

const ID = '11111111-1111-4111-8111-111111111111';
const org = { id: ID, slug: 'robotics', name: 'Robotics Club', description: 'We build robots', logoUrl: null, verificationStatus: 'verified', followerCount: 3 };
const events = {
  upcoming: [{ id: '22222222-2222-4222-8222-222222222222', title: 'Hack night', startsAt: '2030-01-01T10:00:00.000Z', endsAt: null, venueName: 'Lab' }],
  past: [{ id: '33333333-3333-4333-8333-333333333333', title: 'Old talk', startsAt: '2020-01-01T10:00:00.000Z', endsAt: null, venueName: null }],
};
const answer = (url: string) => {
  const path = new URL(url).pathname;
  const data = path.endsWith('/events') ? events : path === '/v1/users/me/following' ? [] : org;
  return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
};

async function renderPage(session: Session | null) {
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => answer(String(url))));
  vi.resetModules();
  const { AuthProvider } = await import('../src/auth/auth-context');
  const { OrganizerPublicPage } = await import('../src/pages/organizers');
  render(
    <AuthProvider initial={session}>
      <MemoryRouter initialEntries={[`/organizers/${ID}`]}>
        <Routes><Route path="/organizers/:organizerId" element={<OrganizerPublicPage />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('public organizer page', () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('shows the badge, follower count and both event lists to a visitor, with a sign-in prompt instead of Follow', async () => {
    await renderPage(null);
    expect(await screen.findByText(/Verified/)).toBeTruthy();
    expect(screen.getByText('3 followers')).toBeTruthy();
    expect(screen.getByText('Hack night')).toBeTruthy();
    expect(screen.getByText('Old talk')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Follow' })).toBeNull();
    expect(screen.getByText('Sign in')).toBeTruthy();
  });
  it('offers Follow to a signed-in student', async () => {
    await renderPage({ userId: 'u', displayName: 'S', roles: ['student'], accessToken: 't' });
    expect(await screen.findByRole('button', { name: 'Follow' })).toBeTruthy();
  });
});
