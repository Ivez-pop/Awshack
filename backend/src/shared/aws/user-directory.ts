import { AdminAddUserToGroupCommand, AdminGetUserCommand, AdminListGroupsForUserCommand, AdminRemoveUserFromGroupCommand, CognitoIdentityProviderClient, UserNotFoundException } from '@aws-sdk/client-cognito-identity-provider';

export interface UserDirectory {
  /** Email and display name of a Cognito user, looked up by the verified token's `sub`. Never takes identity from the request. */
  lookup(sub: string): Promise<{ email: string; name: string }>;
}

/** Roles are Cognito groups; tokens pick up a change at their next refresh (at most the access token lifetime). */
export interface RoleDirectory {
  /** Null when the user does not exist. */
  roles(sub: string): Promise<string[] | null>;
  grant(sub: string, role: string): Promise<void>;
  revoke(sub: string, role: string): Promise<void>;
}

/** Access tokens carry no email, so the ticket email address is read from the pool (the pool uses email as username, so `sub` is the username). */
export class CognitoUserDirectory implements UserDirectory, RoleDirectory {
  constructor(private readonly cognito: CognitoIdentityProviderClient, private readonly userPoolId: string) {}
  async lookup(sub: string) {
    const r = await this.cognito.send(new AdminGetUserCommand({ UserPoolId: this.userPoolId, Username: sub }));
    const attr = (n: string) => r.UserAttributes?.find((a) => a.Name === n)?.Value;
    const email = attr('email');
    if (!email) throw new Error('user has no email');
    return { email: email.trim().toLowerCase(), name: attr('name')?.trim() || email.split('@')[0]! };
  }
  async roles(sub: string) {
    try {
      const r = await this.cognito.send(new AdminListGroupsForUserCommand({ UserPoolId: this.userPoolId, Username: sub }));
      return (r.Groups ?? []).map((g) => g.GroupName!).filter(Boolean);
    } catch (e) { if (e instanceof UserNotFoundException) return null; throw e; }
  }
  async grant(sub: string, role: string) { await this.cognito.send(new AdminAddUserToGroupCommand({ UserPoolId: this.userPoolId, Username: sub, GroupName: role })); }
  async revoke(sub: string, role: string) { await this.cognito.send(new AdminRemoveUserFromGroupCommand({ UserPoolId: this.userPoolId, Username: sub, GroupName: role })); }
}
