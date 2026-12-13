import { describe, expect, it } from 'vitest';
import * as auth from '../../../src/modules/auth/schemas';
import { collegeEmail } from '../../../src/shared/validation';

describe('auth contracts', () => {
  const valid = { email: 'asha@example.edu', password: 'correct-horse-battery', displayName: 'Asha Rao' };

  it('defaults requestedRole to student', () => {
    expect(auth.RegisterBody.parse(valid).requestedRole).toBe('student');
  });
  it('never allows self-registration as admin', () => {
    expect(auth.RegisterBody.safeParse({ ...valid, requestedRole: 'admin' }).success).toBe(false);
  });
  it('rejects short passwords', () => {
    expect(auth.RegisterBody.safeParse({ ...valid, password: 'short' }).success).toBe(false);
  });
  it('college email schema accepts configured domains only (case-insensitive)', () => {
    const s = collegeEmail(['example.edu']);
    expect(s.safeParse('a@Example.edu').success).toBe(true);
    expect(s.safeParse('a@gmail.com').success).toBe(false);
  });
});
