import { describe, expect, it } from 'vitest';
import { auth, events } from '@cep/validation';
import { validateForm } from '../src/forms';

describe('validateForm', () => {
  it('returns parsed data (with defaults) when valid', () => {
    const r = validateForm(auth.RegisterBody, { email: 'a@example.edu', password: 'long-enough-password', displayName: 'Asha' });
    expect(r).toMatchObject({ ok: true, data: { requestedRole: 'student' } });
  });
  it('reports the first message per field', () => {
    const r = validateForm(auth.RegisterBody, { email: 'nope', password: 'short', displayName: '' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['displayName', 'email', 'password']);
  });
  it('attaches cross-field errors to the offending field', () => {
    const r = validateForm(events.CreateEventBody, {
      title: 'Hack Night', category: 'tech', registrationOpensAt: '2026-03-02T10:00:00Z', registrationClosesAt: '2026-03-01T10:00:00Z',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.registrationClosesAt).toMatch(/after/);
  });
});
