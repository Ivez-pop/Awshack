import { useParams } from 'react-router-dom';
import { PlannedPage } from '../components/PlannedPage';

export const PosterUploadPage = () => (
  <PlannedPage title="Create event from poster" module="posterAi" endpoints={['POST /v1/poster-extractions/upload-url', 'POST /v1/poster-extractions']}>
    <p>Accepted: JPEG, PNG, PDF up to 10 MB. Extracted values are only suggestions until you confirm them.</p>
  </PlannedPage>
);
export const ExtractionReviewPage = () => {
  const { extractionId } = useParams();
  return <PlannedPage title="Review extracted information" module="posterAi" endpoints={[`GET /v1/poster-extractions/${extractionId}`, 'PATCH …/fields', 'POST …/confirm']}>
    <p>Will show each field with confidence, source text, and missing/conflicting warnings.</p>
  </PlannedPage>;
};
export const TicketsPage = () => <PlannedPage title="My tickets" module="ticketing" endpoints={['GET /v1/tickets/mine']}><p>Tickets will be cached for offline display.</p></PlannedPage>;
export const TicketPage = () => <PlannedPage title="QR ticket" module="ticketing" endpoints={['GET /v1/tickets/{ticketId}']} />;
export const GateManagementPage = () => <PlannedPage title="Gate management" module="gates" endpoints={['GET /v1/events/{eventId}/gates', 'PUT /v1/gates/{gateId}/volunteers/{userId}', 'GET /v1/events/{eventId}/headcount']} />;
export const ScannerLauncherPage = () => <PlannedPage title="Scanner" module="gates" endpoints={['POST /v1/scanner-devices/enroll']}><p>The scanner is a separate app: <code>apps/scanner</code>.</p></PlannedPage>;
export const AssistantPage = () => <PlannedPage title="Event assistant" module="eventAssistant" endpoints={['POST /v1/events/{eventId}/assistant/conversations/{conversationId}/messages']} />;
export const LiveRoomPage = () => <PlannedPage title="Live event room" module="notifications" endpoints={['GET /v1/events/{eventId}/chat/ws', 'GET …/questions', 'GET …/polls']} />;
export const AnalyticsPage = () => <PlannedPage title="Event analytics" module="analytics" endpoints={['GET /v1/events/{eventId}/analytics/{metric}', 'POST /v1/analytics/exports']} />;
export const ProfilePage = () => <PlannedPage title="My profile" module="auth" endpoints={['GET /v1/users/me', 'PATCH /v1/users/me', 'GET/PUT /v1/users/me/notification-preferences']} />;
export const OrganizerProfilePage = () => <PlannedPage title="Organizer profile" module="organizers" endpoints={['GET /v1/organizers/{organizerId}', 'PUT /v1/organizers/{organizerId}/follow']} />;
export const NotFoundPage = () => <div><h1>Page not found</h1></div>;
export const ForbiddenPage = () => <div role="alert"><h1>Not allowed</h1><p>Your role does not have access to this page.</p></div>;
