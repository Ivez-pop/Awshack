import { describe, expect, it } from 'vitest';
import * as organizers from '../../../src/modules/organizers/schemas';

describe('organizer contracts', () => {
  it('accepts a well-formed slug and rejects uppercase/spaces', () => {
    const base = { name: 'Robotics Club' };
    expect(organizers.CreateOrganizerBody.safeParse({ ...base, slug: 'robotics-club' }).success).toBe(true);
    expect(organizers.CreateOrganizerBody.safeParse({ ...base, slug: 'Robotics Club' }).success).toBe(false);
  });
  it('update cannot change the slug', () => {
    expect(Object.keys(organizers.UpdateOrganizerBody.shape)).not.toContain('slug');
  });
});
