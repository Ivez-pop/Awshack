import type { z } from 'zod';
import { AppError } from '../../shared';
import type { Handler, HandlerMap } from '../../shared';
import type { Principal, Role } from '../../shared/types';
import { ROLES } from '../../shared/types';
import type { AdminStore } from '../../shared/aws/admin';
import type { ProfileStore } from '../../shared/aws/profiles';
import type { RoleDirectory, UserDirectory } from '../../shared/aws/user-directory';
import type { UpdateProfileBody } from './schemas';

export interface AuthFlowDeps {
  users: UserDirectory & RoleDirectory;
  profiles: ProfileStore;
  admin: Pick<AdminStore, 'recordAudit' | 'isSuspended'>;
  now?: () => Date;
}

/**
 * Profile and role management on Cognito. Sign-up, verification, sign-in, refresh, sign-out and password reset run in the browser
 * directly against Cognito (gatepass/web/src/auth/cognito.ts), so the /v1/auth/* operations stay unimplemented here by design.
 */
export const AUTH_OPERATION_IDS = ['auth.getMe', 'auth.updateMe', 'auth.listUserRoles', 'auth.grantRole', 'auth.revokeRole'] as const;

const user = (p: Principal | null) => { if (p?.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.'); return p; };
const adminOnly = (p: Principal | null) => { const u = user(p); if (!u.roles.includes('admin')) throw new AppError('FORBIDDEN', 'Your role does not permit this action.'); return u; };
const known = (roles: string[]) => roles.filter((r): r is Role => (ROLES as readonly string[]).includes(r));

export function createAuthHandlers(d: AuthFlowDeps): HandlerMap {
  const now = () => (d.now ?? (() => new Date()))().toISOString();
  const summary = async (sub: string, roles: Role[]) => {
    const [me, suspended] = await Promise.all([d.users.lookup(sub), d.admin.isSuspended(sub, now())]);
    return { id: sub, email: me.email, displayName: me.name, roles, emailVerified: true, status: suspended ? 'suspended' as const : 'active' as const };
  };
  const profile = async (sub: string, roles: Role[]) => ({ ...(await summary(sub, roles)), ...(await d.profiles.get(sub)) });

  const changeRole = (grant: boolean): Handler => async ({ principal, params }) => {
    const a = adminOnly(principal);
    const { userId, role } = params as { userId: string; role: Role };
    if (!grant && role === 'admin' && userId === a.userId) throw new AppError('UNPROCESSABLE', 'You cannot remove your own admin role.');
    const current = await d.users.roles(userId);
    if (!current) throw new AppError('NOT_FOUND', 'User not found.');
    if (grant !== current.includes(role)) {
      await (grant ? d.users.grant(userId, role) : d.users.revoke(userId, role));
      await d.admin.recordAudit({ action: grant ? 'role.grant' : 'role.revoke', actorUserId: a.userId, targetType: 'user', targetId: userId, at: now(), metadata: { role } });
    }
    return summary(userId, known(grant ? [...new Set([...current, role])] : current.filter((r) => r !== role)));
  };

  return {
    'auth.getMe': async ({ principal }) => { const u = user(principal); return profile(u.userId, [...u.roles]); },
    // displayName is a Cognito attribute: the browser updates it with the user's own token (cognito.ts updateName)
    'auth.updateMe': async ({ principal, body }) => {
      const u = user(principal);
      const { displayName: _cognitoOwned, ...rest } = body as z.infer<typeof UpdateProfileBody>;
      await d.profiles.update(u.userId, rest);
      return profile(u.userId, [...u.roles]);
    },
    'auth.listUserRoles': async ({ principal, params }) => {
      adminOnly(principal);
      const roles = await d.users.roles(params.userId!);
      if (!roles) throw new AppError('NOT_FOUND', 'User not found.');
      return known(roles);
    },
    'auth.grantRole': changeRole(true),
    'auth.revokeRole': changeRole(false),
  };
}
