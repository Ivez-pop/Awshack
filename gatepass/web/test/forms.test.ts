import { describe, expect, it } from 'vitest';
import { CreateEventBody } from '@contracts/modules/events/schemas';
import { validateForm } from '../src/forms';

describe('validateForm', () => {
  it('returns parsed data (with defaults) when valid', () => {
    expect(validateForm(CreateEventBody, { title: 'Hack Night', category: 'tech' })).toMatchObject({ ok: true, data: { description: '' } });
  });
  it('reports the first message per field', () => {
    const r = validateForm(CreateEventBody, { title: 'x', category: '' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['category', 'title']);
  });
  it('attaches cross-field errors to the offending field', () => {
    const r = validateForm(CreateEventBody, {
      title: 'Hack Night', category: 'tech', registrationOpensAt: '2026-03-02T10:00:00Z', registrationClosesAt: '2026-03-01T10:00:00Z',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.registrationClosesAt).toMatch(/after/);
  });
});
