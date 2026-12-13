import { describe, expect, it } from 'vitest';
import * as ticketing from '../../../src/modules/ticketing/schemas';
import { ticketingModule } from '../../../src/modules/ticketing/routes';

describe('ticketing contracts', () => {
  it('registration requires a ticket type id', () => {
    expect(ticketing.RegisterForEventBody.safeParse({}).success).toBe(false);
  });
  it('device-only endpoints never accept user credentials', () => {
    const device = ticketingModule.routes.filter((r) => r.auth === 'device').map((r) => r.operationId).sort();
    expect(device).toEqual(['ticketing.getOfflineSnapshot', 'ticketing.getVerificationKeys', 'ticketing.verify']);
  });
});
