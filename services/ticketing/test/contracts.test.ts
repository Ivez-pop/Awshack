import { describe, expect, it } from 'vitest';
import { ticketing } from '@cep/validation';
import { ticketingModule } from '../src/routes';

describe('ticketing contracts', () => {
  it('registration requires a ticket type id', () => {
    expect(ticketing.RegisterForEventBody.safeParse({}).success).toBe(false);
  });
  it('device-only endpoints never accept user credentials', () => {
    const device = ticketingModule.routes.filter((r) => r.auth === 'device').map((r) => r.operationId).sort();
    expect(device).toEqual(['ticketing.getOfflineSnapshot', 'ticketing.getVerificationKeys', 'ticketing.verify']);
  });
});
