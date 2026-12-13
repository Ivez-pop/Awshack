import type { organizers } from '@cep/validation';
import type { z } from 'zod';

type Organizer = z.infer<typeof organizers.OrganizerSchema>;

export interface OrganizerRepository {
  create(input: z.infer<typeof organizers.CreateOrganizerBody> & { ownerUserId: string }): Promise<Organizer>;
  findById(id: string): Promise<Organizer | null>;
  update(id: string, patch: z.infer<typeof organizers.UpdateOrganizerBody>): Promise<Organizer>;
  isMember(organizerId: string, userId: string): Promise<boolean>; // basis for event ownership checks
  setVerificationStatus(id: string, status: Organizer['verificationStatus'], reviewedBy: string): Promise<void>;
}

export interface FollowRepository {
  /** Must be INSERT ... ON CONFLICT DO NOTHING on (organizer_id, user_id) so duplicates are impossible. */
  follow(organizerId: string, userId: string): Promise<{ created: boolean }>;
  unfollow(organizerId: string, userId: string): Promise<{ removed: boolean }>;
  listFollowers(organizerId: string, page: { limit: number; cursor?: string }): Promise<{ userId: string; displayName: string; followedAt: Date }[]>;
  listFollowing(userId: string, page: { limit: number; cursor?: string }): Promise<unknown[]>;
  countFollowers(organizerId: string): Promise<number>;
}
