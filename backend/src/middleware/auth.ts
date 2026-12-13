import type { Principal } from '../shared/types';

export interface AuthRequest {
  headers: Record<string, string | string[] | undefined>;
}

/**
 * Turns request credentials into a Principal. Planned adapters: Cognito JWT verification for users
 * (roles loaded from user_roles) and device-token lookup for scanners. Return null for "no/invalid credentials".
 */
export interface AuthProvider {
  authenticate(req: AuthRequest): Promise<Principal | null>;
}

/** Default until a real provider exists: nobody is authenticated, so every protected route answers 401. */
export const noAuthProvider: AuthProvider = { authenticate: async () => null };

/** Answers "may this principal manage this resource?" (event ownership, gate assignment, ticket holder...). */
export interface OwnershipResolver {
  canManage(principal: Principal, resource: string, id: string): Promise<boolean>;
}

export interface ReadinessCheck {
  name: string;
  run(): Promise<void>; // throw when unhealthy
}
