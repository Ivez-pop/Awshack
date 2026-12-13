// Cognito Pre sign-up trigger: the server-side gate for self sign-up. The web form check is a convenience only.
export const parseDomains = (csv: string | undefined): string[] =>
  (csv ?? '').split(',').map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);

/** Exact domain match (subdomains are not accepted); exactly one "@" so `a@evil.com@college.edu` fails. */
export function isCollegeEmail(email: unknown, domains: readonly string[]): boolean {
  if (typeof email !== 'string') return false;
  const parts = email.trim().toLowerCase().split('@');
  return parts.length === 2 && !!parts[0] && domains.includes(parts[1]!);
}

interface PreSignUpEvent {
  triggerSource: string;
  request: { userAttributes: Record<string, string> };
  response: { autoConfirmUser?: boolean; autoVerifyEmail?: boolean };
}

export const preSignUp = (domains: readonly string[]) => async <E extends PreSignUpEvent>(event: E): Promise<E> => {
  // Administrators create users deliberately (also how existing accounts were made); only self sign-up is restricted.
  if (event.triggerSource === 'PreSignUp_AdminCreateUser') return event;
  if (!domains.length || !isCollegeEmail(event.request.userAttributes.email, domains)) {
    throw new Error('Sign-up is limited to college email addresses.');
  }
  event.response.autoConfirmUser = false;
  event.response.autoVerifyEmail = false; // the emailed code is what verifies ownership
  return event;
};

export const handler = (event: PreSignUpEvent) => preSignUp(parseDomains(process.env.COLLEGE_EMAIL_DOMAINS))(event);
