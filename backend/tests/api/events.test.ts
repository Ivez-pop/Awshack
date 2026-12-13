import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backends } from './helpers/flow-app';
import type { Flow } from './helpers/flow-app';
import type { MemoryGateFlowStore } from './helpers/memory-store';

// Publishing needs an admin approval (AdminStore), which the memory app does not wire; setStatus stands in for it.
const memory = backends[0]!;

describe(`events management (${memory.name})`, () => {
  let f: Flow;
  const create = async (over: Record<string, unknown> = {}) => (await f.call('POST', '/v1/events', f.alice, { title: 'Hack Night', category: 'tech', capacity: 100, ...over })).body.data;
  const publish = (id: string) => (f.store as unknown as MemoryGateFlowStore).setStatus(id, 'published');
  beforeAll(async () => { f = await memory.start(); });
  afterAll(() => f.stop());

  it('discovery lists only published events and filters by text, category and registration window', async () => {
    const a = await create({ title: 'Robotics Expo', category: 'tech' });
    const b = await create({ title: 'Poetry Slam', category: 'arts', registrationClosesAt: '2026-03-01T00:00:00Z' });
    await create({ title: 'Secret Draft', category: 'tech' });
    publish(a.id); publish(b.id);
    const titles = async (qs: string) => ((await f.call('GET', `/v1/events${qs}`, null)).body.data as { title: string }[]).map((e) => e.title);
    expect(await titles('')).toEqual(expect.arrayContaining(['Robotics Expo', 'Poetry Slam']));
    expect(await titles('')).not.toContain('Secret Draft');
    expect(await titles('?q=robot')).toEqual(['Robotics Expo']);
    expect(await titles('?category=arts')).toEqual(['Poetry Slam']);
    expect(await titles('?registrationOpen=true')).not.toContain('Poetry Slam'); // closed before the test clock
  });

  it('lists my events in every status, and nobody else\'s', async () => {
    const mine = await create({ title: 'Mine Only' });
    const forAlice = (await f.call('GET', '/v1/events/managed', f.alice)).body.data as { id: string }[];
    const forBob = (await f.call('GET', '/v1/events/managed', f.bob)).body.data as { id: string }[];
    expect(forAlice.map((e) => e.id)).toContain(mine.id);
    expect(forBob.map((e) => e.id)).not.toContain(mine.id);
  });

  it('edits with optimistic concurrency and refuses a stale version', async () => {
    const e = await create();
    const ok = await f.call('PATCH', `/v1/events/${e.id}`, f.alice, { title: 'Hack Night II', expectedVersion: e.version });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ title: 'Hack Night II', version: e.version + 1 });
    expect((await f.call('PATCH', `/v1/events/${e.id}`, f.alice, { title: 'Lost update', expectedVersion: e.version })).status).toBe(409);
    expect((await f.call('PATCH', `/v1/events/${e.id}`, f.bob, { title: 'Not mine', expectedVersion: e.version + 1 })).status).toBe(403);
  });

  it('stores schedule and ticket types, derives start/end and shows them on the event page', async () => {
    const e = await create({ capacity: 50 });
    expect((await f.call('PUT', `/v1/events/${e.id}/schedule`, f.alice, { items: [
      { title: 'Finals', startsAt: '2026-04-02T14:00:00Z', endsAt: '2026-04-02T16:00:00Z' },
      { title: 'Kickoff', startsAt: '2026-04-01T09:00:00Z', endsAt: '2026-04-01T10:00:00Z', venue: 'Hall A' },
    ] })).status).toBe(200);
    expect((await f.call('PUT', `/v1/events/${e.id}/ticket-types`, f.alice, { ticketTypes: [{ name: 'General', capacity: 60 }] })).status).toBe(422); // over capacity
    expect((await f.call('PUT', `/v1/events/${e.id}/ticket-types`, f.alice, { ticketTypes: [{ name: 'General', capacity: 40 }, { name: 'VIP', capacity: 10, eligibility: { yearsOfStudy: [4] } }] })).status).toBe(200);
    const ev = (await f.store.getEvent(e.id))!;
    expect(ev).toMatchObject({ startsAt: '2026-04-01T09:00:00.000Z', endsAt: '2026-04-02T16:00:00.000Z' });
    expect(ev.schedule!.map((s) => s.title)).toEqual(['Kickoff', 'Finals']);
    expect(ev.ticketTypes!.map((t) => t.name)).toEqual(['General', 'VIP']);
  });

  it('cancels only a published event, after which it cannot be edited', async () => {
    const e = await create();
    expect((await f.call('POST', `/v1/events/${e.id}/cancel`, f.alice, { reason: 'Venue flooded' })).status).toBe(409);
    publish(e.id);
    const c = await f.call('POST', `/v1/events/${e.id}/cancel`, f.alice, { reason: 'Venue flooded' });
    expect(c.body.data.status).toBe('cancelled');
    expect((await f.call('PATCH', `/v1/events/${e.id}`, f.alice, { title: 'Back again', expectedVersion: c.body.data.version })).status).toBe(409);
  });

  it('issues a presigned poster upload bound to type and size, under uploads/events/<id>/', async () => {
    const e = await create();
    const r = await f.call('POST', `/v1/events/${e.id}/assets/upload-url`, f.alice, { kind: 'poster', contentType: 'image/png', sizeBytes: 2048 });
    expect(r.status).toBe(201);
    const url = new URL(r.body.data.url);
    expect(url.pathname).toMatch(new RegExp(`^/uploads/events/${e.id}/poster-.+\\.png$`));
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    expect((await f.store.getEvent(e.id))!.posterKey).toBe(url.pathname.slice(1));
    expect((await f.call('POST', `/v1/events/${e.id}/assets/upload-url`, f.alice, { kind: 'poster', contentType: 'image/gif', sizeBytes: 10 })).status).toBe(400);
  });
});
