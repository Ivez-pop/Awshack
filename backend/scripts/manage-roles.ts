// Admin tool for roles (Cognito groups). Self sign-up only ever yields "student"; everything else is granted here.
//   COGNITO_USER_POOL_ID=<id> AWS_REGION=<region> npx tsx scripts/manage-roles.ts grant|revoke <email> <role> [<role>...]
//   COGNITO_USER_POOL_ID=<id> AWS_REGION=<region> npx tsx scripts/manage-roles.ts list <email>
// AWS credentials come from the environment/profile of whoever runs it; nothing is stored in the repo.
import {
  AdminAddUserToGroupCommand, AdminListGroupsForUserCommand, AdminRemoveUserFromGroupCommand, CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { ROLES } from '../src/shared/types';
import type { Role } from '../src/shared/types';

type Send = (cmd: object) => Promise<any>;

export function parseRoles(input: string[]): Role[] {
  const bad = input.filter((r) => !(ROLES as readonly string[]).includes(r));
  if (!input.length || bad.length) throw new Error(`Roles must be from: ${ROLES.join(', ')}${bad.length ? ` (got: ${bad.join(', ')})` : ''}`);
  return [...new Set(input)] as Role[];
}

export async function run(argv: string[], pool: string, send: Send): Promise<string[]> {
  const [action, email, ...rest] = argv;
  if (!pool) throw new Error('Set COGNITO_USER_POOL_ID.');
  if (!email?.includes('@') || !['grant', 'revoke', 'list'].includes(action ?? '')) throw new Error('Usage: grant|revoke <email> <role>... | list <email>');
  if (action !== 'list') {
    const Command = action === 'grant' ? AdminAddUserToGroupCommand : AdminRemoveUserFromGroupCommand;
    for (const role of parseRoles(rest)) await send(new Command({ UserPoolId: pool, Username: email, GroupName: role }));
  }
  const { Groups = [] } = await send(new AdminListGroupsForUserCommand({ UserPoolId: pool, Username: email }));
  return Groups.map((g: { GroupName: string }) => g.GroupName).sort();
}

if (process.argv[1]?.endsWith('manage-roles.ts')) {
  const client = new CognitoIdentityProviderClient({});
  run(process.argv.slice(2), process.env.COGNITO_USER_POOL_ID ?? '', (c) => client.send(c as never))
    .then((roles) => console.log(`roles: ${roles.join(', ') || '(none)'}`))
    .catch((e: Error) => { console.error(e.message); process.exit(1); });
}
