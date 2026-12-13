import type { ReactNode } from 'react';
import type { Role } from '@contracts/shared/types';
import { ForgotPasswordPage, LoginPage, SignUpPage, VerifyPage } from './pages/auth';
import { ProfilePage } from './pages/profile';
import { EventPage, MyCertificatesPage, MyTicketsPage, VerifyCertificatePage } from './pages/tickets';
import { EventCreatePage, EventWorkspacePage } from './pages/events';

export interface AppRoute {
  path: string;
  element: ReactNode;
  /** 'public' = no sign-in; 'any' = any signed-in user; otherwise one of these roles. */
  access: 'public' | 'any' | readonly Role[];
  /** Shown in the navigation for users who may open it. */
  nav?: string;
}

const organiser = ['organizer', 'admin'] as const;

/** Single source of truth for routing, route protection and navigation. */
export const appRoutes: readonly AppRoute[] = [
  { path: '/login', element: <LoginPage />, access: 'public' },
  { path: '/signup', element: <SignUpPage />, access: 'public' },
  { path: '/verify', element: <VerifyPage />, access: 'public' },
  { path: '/forgot-password', element: <ForgotPasswordPage />, access: 'public' },
  { path: '/profile', element: <ProfilePage />, access: 'any', nav: 'Profile' },
  { path: '/events/:eventId', element: <EventPage />, access: 'any' },
  { path: '/certificates/:code', element: <VerifyCertificatePage />, access: 'public' },
  { path: '/certificates', element: <MyCertificatesPage />, access: 'any', nav: 'My certificates' },
  { path: '/tickets', element: <MyTicketsPage />, access: 'any', nav: 'My tickets' },
  { path: '/organizer/events/new', element: <EventCreatePage />, access: organiser, nav: 'New event' },
  { path: '/organizer/events/:eventId', element: <EventWorkspacePage />, access: organiser },
];
