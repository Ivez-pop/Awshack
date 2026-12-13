import { AdminGetUserCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';

export interface UserDirectory {
  /** Email and display name of a Cognito user, looked up by the verified token's `sub`. Never takes identity from the request. */
  lookup(sub: string): Promise<{ email: string; name: string }>;
}

/** Access tokens carry no email, so the ticket email address is read from the pool (the pool uses email as username, so `sub` is the username). */
export class CognitoUserDirectory implements UserDirectory {
  constructor(private readonly cognito: CognitoIdentityProviderClient, private readonly userPoolId: string) {}
  async lookup(sub: string) {
    const r = await this.cognito.send(new AdminGetUserCommand({ UserPoolId: this.userPoolId, Username: sub }));
    const attr = (n: string) => r.UserAttributes?.find((a) => a.Name === n)?.Value;
    const email = attr('email');
    if (!email) throw new Error('user has no email');
    return { email: email.trim().toLowerCase(), name: attr('name')?.trim() || email.split('@')[0]! };
  }
}
