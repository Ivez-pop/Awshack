export interface OrganizerService {
  follow(userId: string, organizerId: string): Promise<void>;
  unfollow(userId: string, organizerId: string): Promise<void>;
  requestVerification(actorId: string, organizerId: string, evidenceUploadId?: string): Promise<void>;
}

/** Published by this module for notifications (Module 07) to fan out; see docs/architecture/ARCHITECTURE.md. */
export type OrganizerDomainEvent =
  | { type: 'organizer.followed'; organizerId: string; userId: string }
  | { type: 'organizer.verified'; organizerId: string };
