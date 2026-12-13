import { PlannedPage } from '../components/PlannedPage';

export const StudentDashboard = () => <PlannedPage title="Student dashboard" module="analytics" endpoints={['GET /v1/dashboards/student', 'GET /v1/registrations/mine']} />;
export const OrganizerDashboard = () => <PlannedPage title="Organizer dashboard" module="analytics" endpoints={['GET /v1/dashboards/organizer', 'GET /v1/events/managed']} />;
export const VolunteerDashboard = () => <PlannedPage title="Volunteer dashboard" module="analytics" endpoints={['GET /v1/dashboards/volunteer']}>
  <p>Gate assignments will open the scanner app (<code>apps/scanner</code>).</p>
</PlannedPage>;
export const FacultyDashboard = () => <PlannedPage title="Faculty dashboard" module="analytics" endpoints={['GET /v1/dashboards/faculty', 'GET /v1/events/{eventId}/attendance.csv']} />;
export const AdminDashboard = () => <PlannedPage title="Admin dashboard" module="administration" endpoints={['GET /v1/dashboards/admin', 'GET /v1/admin/activity', 'GET /v1/admin/reports', 'GET /v1/admin/event-approvals']} />;
