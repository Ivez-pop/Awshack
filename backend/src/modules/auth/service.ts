import type { Role } from '../../shared/types';
import type * as auth from './schemas';
import type { z } from 'zod';

export type SessionTokens = z.infer<typeof auth.SessionTokens>;

/**
 * Port to the identity provider (Amazon Cognito is the planned adapter, see docs/architecture/AWS_ARCHITECTURE.md).
 * The provider owns credentials and tokens; our database owns roles, profile and suspension state.
 */
export interface IdentityProvider {
  signUp(email: string, password: string): Promise<{ subject: string }>;
  confirmEmail(token: string): Promise<{ subject: string }>;
  signIn(email: string, password: string): Promise<{ subject: string; accessToken: string; refreshToken: string; expiresAt: Date }>;
  refresh(refreshToken: string): Promise<{ accessToken: string; refreshToken: string; expiresAt: Date }>;
  startPasswordReset(email: string): Promise<void>;
  confirmPasswordReset(token: string, newPassword: string): Promise<void>;
  signOut(accessToken: string): Promise<void>;
}

export interface AuthService {
  register(input: z.infer<typeof auth.RegisterBody>): Promise<z.infer<typeof auth.UserSummary>>;
  verifyEmail(token: string): Promise<void>;
  login(email: string, password: string, meta: { userAgent?: string; ip?: string }): Promise<SessionTokens>;
  grantRole(actorId: string, userId: string, role: Role): Promise<void>;
  revokeRole(actorId: string, userId: string, role: Role): Promise<void>;
}
