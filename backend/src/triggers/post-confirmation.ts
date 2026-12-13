// Cognito Post confirmation trigger: every self-registered user becomes a student, and only a student.
// Other roles are granted by an administrator (backend/scripts/manage-roles.ts).
import { AdminAddUserToGroupCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';

interface PostConfirmationEvent {
  triggerSource: string;
  userPoolId: string;
  userName: string;
}

export const postConfirmation = (send: (cmd: AdminAddUserToGroupCommand) => Promise<unknown>) => async <E extends PostConfirmationEvent>(event: E): Promise<E> => {
  // Not for password resets (PostConfirmation_ConfirmForgotPassword): those users already have their roles.
  if (event.triggerSource === 'PostConfirmation_ConfirmSignUp') {
    await send(new AdminAddUserToGroupCommand({ UserPoolId: event.userPoolId, Username: event.userName, GroupName: 'student' }));
  }
  return event;
};

const client = new CognitoIdentityProviderClient({});
export const handler = postConfirmation((c) => client.send(c));
