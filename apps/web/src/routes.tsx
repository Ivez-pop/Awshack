import type { ReactNode } from 'react';
import type { Role } from '@cep/types';
import { ForgotPasswordPage, LoginPage, RegisterPage, VerifyEmailPage } from './pages/auth';
import { AdminDashboard, FacultyDashboard, OrganizerDashboard, StudentDashboard, VolunteerDashboard } from './pages/dashboards';
import { EventCreatePage, EventDetailsPage, EventDiscoveryPage } from './pages/events';
import {
  AnalyticsPage, AssistantPage, ExtractionReviewPage, GateManagementPage, LiveRoomPage, OrganizerProfilePage,
  PosterUploadPage, ProfilePage, ScannerLauncherPage, TicketPage, TicketsPage,
} from './pages/others';

export interface AppRoute {
  path: string;
  element: ReactNode;
  /** 'public' = no sign-in; 'any' = any signed-in user; otherwise one of these roles. */
  access: 'public' | 'any' | readonly Role[];
  /** Shown in the navigation for users who may open it. */
  nav?: string;
}

/** Single source of truth for routing, route protection and navigation. */
export const appRoutes: readonly AppRoute[] = [
  { path: '/login', element: <LoginPage />, access: 'public' },
  { path: '/register', element: <RegisterPage />, access: 'public' },
  { path: '/verify-email', element: <VerifyEmailPage />, access: 'public' },
  { path: '/forgot-password', element: <ForgotPasswordPage />, access: 'public' },
  { path: '/events', element: <EventDiscoveryPage />, access: 'public', nav: 'Events' },
  { path: '/events/:eventId', element: <EventDetailsPage />, access: 'public' },
  { path: '/organizers/:organizerId', element: <OrganizerProfilePage />, access: 'public' },
  { path: '/profile', element: <ProfilePage />, access: 'any', nav: 'Profile' },
  { path: '/dashboard/student', element: <StudentDashboard />, access: ['student'], nav: 'Dashboard' },
  { path: '/dashboard/organizer', element: <OrganizerDashboard />, access: ['organizer'], nav: 'Dashboard' },
  { path: '/dashboard/volunteer', element: <VolunteerDashboard />, access: ['volunteer'], nav: 'Dashboard' },
  { path: '/dashboard/faculty', element: <FacultyDashboard />, access: ['faculty'], nav: 'Dashboard' },
  { path: '/dashboard/admin', element: <AdminDashboard />, access: ['admin'], nav: 'Admin' },
  { path: '/tickets', element: <TicketsPage />, access: ['student', 'faculty', 'volunteer', 'organizer'], nav: 'My tickets' },
  { path: '/tickets/:ticketId', element: <TicketPage />, access: 'any' },
  { path: '/events/:eventId/assistant', element: <AssistantPage />, access: 'any' },
  { path: '/events/:eventId/live', element: <LiveRoomPage />, access: 'any' },
  { path: '/organizer/events/new', element: <EventCreatePage />, access: ['organizer'], nav: 'New event' },
  { path: '/organizer/poster', element: <PosterUploadPage />, access: ['organizer'], nav: 'Poster scanner' },
  { path: '/organizer/poster/:extractionId', element: <ExtractionReviewPage />, access: ['organizer'] },
  { path: '/organizer/events/:eventId/gates', element: <GateManagementPage />, access: ['organizer', 'admin'] },
  { path: '/organizer/events/:eventId/analytics', element: <AnalyticsPage />, access: ['organizer', 'faculty', 'admin'] },
  { path: '/volunteer/scanner', element: <ScannerLauncherPage />, access: ['volunteer'], nav: 'Scanner' },
];
