import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { GateFlowStore } from '../../src/shared/aws/store';
import { RegistrationStore } from '../../src/shared/aws/registrations';
import { DDB_LOCAL_DIR, startDynamoLocal } from './helpers/ddb-local';
import { createRegistrationHandlers } from '../../src/modules/ticketing/registration-flow';
import type { ProfileItem } from '../../src/shared/aws/profiles';
import type { CryptoKey } from '../../src/shared';

// Registration is DynamoDB-only (transactions with conditional counters), so this runs on DynamoDB Local.
describe.skipIf(!DDB_LOCAL_DIR)('registration with ticket types (DynamoDB Local)', () => {
  let d: Awaited<ReturnType<typeof startDynamoLocal>>;
  let store: GateFlowStore, regs: RegistrationStore;
  const at = new Date('2026-03-14T09:00:00Z');
  const ticket = { expiresAt: '2026-04-14T09:00:00.000Z' };
  const sold = async (eventId: string) => ((await store.getEvent(eventId)) as unknown as { typeSold: Record<string, number>; registered?: number });
  const published = async (capacity: number | null) => {
    const e = await store.createEvent({ ownerSub: 'o', title: 'Gala', description: '', category: 'arts', venueName: null, capacity });
    await d.doc.send(new UpdateCommand({ TableName: d.table, Key: { PK: `EVENT#${e.eventId}`, SK: 'META' }, UpdateExpression: 'SET #s = :p', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':p': 'published' } }));
    return e.eventId;
  };
  const join = async (eventId: string, who: string, type?: { id: string; capacity: number }, when = at) =>
    regs.register({ event: (await store.getEvent(eventId))!, userId: who, email: `${who}@example.edu`, name: who, at: when, ticket, ...(type ? { ticketType: type } : {}) });

  beforeAll(async () => { d = await startDynamoLocal(); store = new GateFlowStore(d.doc, d.table); regs = new RegistrationStore(d.doc, d.table); }, 60_000);
  afterAll(() => d?.stop());

  it('enforces per-type capacity, frees the seat on cancel, and signs the type into the ticket', async () => {
    const eventId = await published(10);
    const vip = { id: '11111111-1111-4111-8111-111111111111', capacity: 1 }, gen = { id: '22222222-2222-4222-8222-222222222222', capacity: 5 };
    expect(await store.updateEvent(eventId, { ticketTypes: [{ ...vip, name: 'VIP', priceMinor: 0 }, { ...gen, name: 'General', priceMinor: 0 }] })).toMatchObject({ typeSold: {} });

    const a = await join(eventId, 'alice', vip);
    expect(a).toMatchObject({ kind: 'confirmed', reg: { ticketTypeId: vip.id }, ticket: { ticketTypeId: vip.id } });
    expect((await join(eventId, 'bob', vip)).kind).toBe('type_full');
    expect((await join(eventId, 'bob', gen)).kind).toBe('confirmed');
    expect(await sold(eventId)).toMatchObject({ registered: 2, typeSold: { [vip.id]: 1, [gen.id]: 1 } });

    if (a.kind !== 'confirmed') throw new Error('unreachable');
    expect((await regs.cancel(a.reg.registrationId, 'alice', at, () => ticket))?.kind).toBe('cancelled');
    expect(await sold(eventId)).toMatchObject({ registered: 1, typeSold: { [vip.id]: 0, [gen.id]: 1 } });
    expect((await join(eventId, 'carol', vip)).kind).toBe('confirmed');
  });

  it('a full event waitlists, and cancelling promotes the head with its own type', async () => {
    const eventId = await published(1);
    const vip = { id: '33333333-3333-4333-8333-333333333333', capacity: 1 }, gen = { id: '44444444-4444-4444-8444-444444444444', capacity: 1 };
    await store.updateEvent(eventId, { ticketTypes: [{ ...vip, name: 'VIP', priceMinor: 0 }, { ...gen, name: 'General', priceMinor: 0 }] });
    const a = await join(eventId, 'alice', vip);
    expect((await join(eventId, 'bob', gen)).kind).toBe('waitlisted');
    if (a.kind !== 'confirmed') throw new Error('unreachable');
    const c = await regs.cancel(a.reg.registrationId, 'alice', at, () => ticket);
    expect(c).toMatchObject({ kind: 'cancelled', promoted: { reg: { userId: 'bob', ticketTypeId: gen.id }, ticket: { ticketTypeId: gen.id } } });
    expect(await sold(eventId)).toMatchObject({ registered: 1, typeSold: { [vip.id]: 0, [gen.id]: 1 } });
    expect((await regs.listForEvent(eventId)).map((r) => [r.userId, r.status])).toEqual([['alice', 'cancelled'], ['bob', 'confirmed']]);
  });

  it('lists the waitlist in promotion order', async () => {
    const eventId = await published(1);
    await join(eventId, 'p1');
    await join(eventId, 'w1', undefined, new Date(at.getTime() + 1));
    await join(eventId, 'w2', undefined, new Date(at.getTime() + 2));
    expect((await regs.listWaitlist(eventId)).map((r) => r.userId)).toEqual(['w1', 'w2']);
  });

  it('events without ticket types keep working', async () => {
    const eventId = await published(null);
    expect((await join(eventId, 'dave')).kind).toBe('confirmed');
  });

  it('the registration handler enforces event and ticket-type eligibility from the profile', async () => {
    const eventId = await published(10);
    const y4 = { id: '55555555-5555-4555-8555-555555555555', capacity: 5 }, open = { id: '66666666-6666-4666-8666-666666666666', capacity: 5 };
    await store.updateEvent(eventId, { eligibility: { departments: ['CSE', 'ECE'] }, ticketTypes: [{ ...y4, name: 'Final years', priceMinor: 0, eligibility: { yearsOfStudy: [4] } }, { ...open, name: 'Everyone', priceMinor: 0 }] });
    const kp = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as unknown as { privateKey: CryptoKey };
    const profiles: Record<string, ProfileItem> = {
      ann: { department: 'cse', yearOfStudy: 4, enrollmentNo: null }, bo: { department: 'ME', yearOfStudy: 4, enrollmentNo: null }, cy: { department: 'ECE', yearOfStudy: 2, enrollmentNo: null },
    };
    const h = createRegistrationHandlers({
      store, registrations: regs, ticketTtlDays: 30, now: () => at,
      users: { lookup: async (sub) => ({ email: `${sub}@example.edu`, name: sub }) },
      profiles: { get: async (u) => profiles[u] ?? { department: null, yearOfStudy: null, enrollmentNo: null } },
      signer: { kid: 'k', sign: async (b) => new Uint8Array(await crypto.subtle.sign('Ed25519', kp.privateKey, b as Uint8Array<ArrayBuffer>)) },
      mailer: { sendTicket: async () => {} },
    });
    const reg = (who: string, ticketTypeId: string) => h['ticketing.register']!({ principal: { kind: 'user', userId: who, roles: ['student'] }, params: { eventId }, body: { ticketTypeId }, query: {} } as never);
    await expect(reg('ann', y4.id)).resolves.toMatchObject({ status: 'confirmed', ticketTypeId: y4.id }); // department match is case-insensitive
    await expect(reg('bo', open.id)).rejects.toMatchObject({ code: 'UNPROCESSABLE', message: 'Open to CSE, ECE only.' });
    await expect(reg('cy', y4.id)).rejects.toMatchObject({ code: 'UNPROCESSABLE', message: 'Open to year 4 students only.' });
    await expect(reg('cy', open.id)).resolves.toMatchObject({ status: 'confirmed' });
    await expect(reg('dee', open.id)).rejects.toMatchObject({ message: 'Add your department to your profile to register.' });
  });
});
