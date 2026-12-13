import { describe, expect, it, vi } from 'vitest';
import { AdminAddUserToGroupCommand } from '@aws-sdk/client-cognito-identity-provider';
import { isCollegeEmail, parseDomains, preSignUp } from '../../src/triggers/pre-signup';
import { postConfirmation } from '../../src/triggers/post-confirmation';
import { parseRoles, run } from '../../scripts/manage-roles';

const domains = parseDomains(' College.edu, @uni.ac.in ,');
const ev = (email: unknown, triggerSource = 'PreSignUp_SignUp') => ({ triggerSource, request: { userAttributes: { email } as Record<string, string> }, response: {} });

describe('pre sign-up trigger', () => {
  it('parses the domain list', () => expect(domains).toEqual(['college.edu', 'uni.ac.in']));
  it.each(['a@college.edu', 'A@COLLEGE.EDU', ' b@uni.ac.in '])('accepts %s', (e) => expect(isCollegeEmail(e, domains)).toBe(true));
  it.each(['a@evil.com', 'a@mail.college.edu', 'a@college.edu.evil.com', 'a@evil.com@college.edu', '@college.edu', 'college.edu', '', undefined])('rejects %s', (e) => expect(isCollegeEmail(e, domains)).toBe(false));
  it('rejects non-college self sign-up and never auto-confirms', async () => {
    await expect(preSignUp(domains)(ev('a@evil.com'))).rejects.toThrow('college email');
    const ok = await preSignUp(domains)(ev('a@college.edu'));
    expect(ok.response).toMatchObject({ autoConfirmUser: false, autoVerifyEmail: false });
  });
  it('fails closed when no domains are configured', async () => {
    await expect(preSignUp([])(ev('a@college.edu'))).rejects.toThrow();
  });
  it('lets administrators create users on other domains', async () => {
    await expect(preSignUp(domains)(ev('a@evil.com', 'PreSignUp_AdminCreateUser'))).resolves.toBeTruthy();
  });
});

describe('post confirmation trigger', () => {
  const e = (triggerSource: string) => ({ triggerSource, userPoolId: 'pool', userName: 'sub-1' });
  it('adds only the student group after sign-up confirmation', async () => {
    const send = vi.fn(async (_c: AdminAddUserToGroupCommand) => ({}));
    await postConfirmation(send)(e('PostConfirmation_ConfirmSignUp'));
    expect(send).toHaveBeenCalledTimes(1);
    const cmd = send.mock.calls[0]![0];
    expect(cmd.input).toEqual({ UserPoolId: 'pool', Username: 'sub-1', GroupName: 'student' });
  });
  it('does nothing after a password reset', async () => {
    const send = vi.fn(async () => ({}));
    await postConfirmation(send)(e('PostConfirmation_ConfirmForgotPassword'));
    expect(send).not.toHaveBeenCalled();
  });
});

describe('manage-roles script', () => {
  it('rejects unknown roles', () => {
    expect(() => parseRoles(['superuser'])).toThrow('Roles must be from');
    expect(() => parseRoles([])).toThrow();
    expect(parseRoles(['admin', 'admin', 'faculty'])).toEqual(['admin', 'faculty']);
  });
  it('grants several roles then lists them', async () => {
    const calls: any[] = [];
    const send = async (c: any) => { calls.push(c); return { Groups: [{ GroupName: 'student' }, { GroupName: 'organizer' }, { GroupName: 'faculty' }] }; };
    expect(await run(['grant', 'a@college.edu', 'organizer', 'faculty'], 'pool', send)).toEqual(['faculty', 'organizer', 'student']);
    expect(calls.filter((c) => c instanceof AdminAddUserToGroupCommand).map((c) => c.input.GroupName)).toEqual(['organizer', 'faculty']);
  });
  it('needs a pool id and a valid action', async () => {
    await expect(run(['grant', 'a@b.c', 'admin'], '', async () => ({}))).rejects.toThrow('COGNITO_USER_POOL_ID');
    await expect(run(['nuke', 'a@b.c'], 'p', async () => ({}))).rejects.toThrow('Usage');
  });
});
