import type { Role } from '../../shared/types';
import type * as auth from './schemas';
import type { z } from 'zod';

type User = z.infer<typeof auth.UserSummary>;

export interface UserRepository {
  findById(id: string): Promise<User | null>;
  findByEmail(email: string): Promise<(User & { externalSubject: string }) | null>;
  create(input: { email: string; displayName: string; externalSubject: string }): Promise<User>;
  markEmailVerified(id: string): Promise<void>;
  setStatus(id: string, status: User['status']): Promise<void>;
  updateProfile(id: string, patch: z.infer<typeof auth.UpdateProfileBody>): Promise<void>;
  listRoles(userId: string): Promise<Role[]>;
  grantRole(userId: string, role: Role, grantedBy: string): Promise<void>;
  revokeRole(userId: string, role: Role): Promise<void>;
}

export interface SessionRepository {
  create(input: { userId: string; refreshTokenHash: string; userAgent?: string; ip?: string; expiresAt: Date }): Promise<{ id: string }>;
  listActive(userId: string): Promise<{ id: string; createdAt: Date; lastSeenAt: Date; userAgent: string | null }[]>;
  rotate(id: string, newRefreshTokenHash: string): Promise<void>;
  revoke(id: string, userId: string): Promise<void>;
  revokeAllForUser(userId: string): Promise<void>;
}
