import type { ReactNode } from 'react';
import type { Role } from '@contracts/shared/types';
import { ForgotPasswordPage, LoginPage, SignUpPage, VerifyPage } from './pages/auth';
import { ProfilePage } from './pages/profile';
import { EventPage, MyCertificatesPage, MyTicketsPage, VerifyCertificatePage } from './pages/tickets';
import { EventCreatePage, EventWorkspacePage } from './pages/events';
import { DiscoverPage, MyEventsPage } from './pages/discover';
import { AdminPage } from './pages/admin';
import { DashboardPage } from './pages/dashboard';
import { NotificationsPage } from './pages/room';
import { FollowingPage, MyOrganizersPage, OrganizerPublicPage, OrganizersPage } from './pages/organizers';

export interface AppRoute {
  path: string;
  element: ReactNode;
  /** 'public' = no sign-in; 'any' = any signed-in user; otherwise one of these roles. */
  access: 'public' | 'any' | readonly Role[];
  /** Shown in the navigation for users who may open it. */
  nav?: string;
  /** Sign-in pages use the bare centred layout; everything else gets the app header. */
  shell?: 'auth';
}

const organiser = ['organizer', 'admin'] as const;

/** Single source of truth for routing, route protection and navigation. */
export const appRoutes: readonly AppRoute[] = [
  { path: '/login', element: <LoginPage />, access: 'public', shell: 'auth' },
  { path: '/signup', element: <SignUpPage />, access: 'public', shell: 'auth' },
  { path: '/verify', element: <VerifyPage />, access: 'public', shell: 'auth' },
  { path: '/forgot-password', element: <ForgotPasswordPage />, access: 'public', shell: 'auth' },
  { path: '/events', element: <DiscoverPage />, access: 'public', nav: 'Events' },
  { path: '/organizers', element: <OrganizersPage />, access: 'public', nav: 'Organizers' },
  { path: '/organizers/:organizerId', element: <OrganizerPublicPage />, access: 'public' },
  { path: '/following', element: <FollowingPage />, access: 'any', nav: 'Following' },
  { path: '/notifications', element: <NotificationsPage />, access: 'any', nav: 'Notifications' },
  { path: '/dashboard', element: <DashboardPage />, access: 'any', nav: 'Dashboard' },
  { path: '/profile', element: <ProfilePage />, access: 'any', nav: 'Profile' },
  { path: '/events/:eventId', element: <EventPage />, access: 'public' },
  { path: '/certificates/:code', element: <VerifyCertificatePage />, access: 'public' },
  { path: '/certificates', element: <MyCertificatesPage />, access: 'any', nav: 'My certificates' },
  { path: '/tickets', element: <MyTicketsPage />, access: 'any', nav: 'My tickets' },
  { path: '/organizer/profile', element: <MyOrganizersPage />, access: ['organizer'], nav: 'My organizer profile' },
  { path: '/organizer/events', element: <MyEventsPage />, access: organiser, nav: 'My events' },
  { path: '/organizer/events/new', element: <EventCreatePage />, access: organiser },
  { path: '/organizer/events/:eventId', element: <EventWorkspacePage />, access: organiser },
  { path: '/admin', element: <AdminPage />, access: ['admin'], nav: 'Admin' },
];
