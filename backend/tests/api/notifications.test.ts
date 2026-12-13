import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { GateFlowStore } from '../../src/shared/aws/store';
import { RegistrationStore } from '../../src/shared/aws/registrations';
import { NotificationStore } from '../../src/shared/aws/notifications';
import { Notifier } from '../../src/modules/notifications/notifier';
import { createNotificationHandlers } from '../../src/modules/notifications/notifications-flow';
import { DDB_LOCAL_DIR, startDynamoLocal } from './helpers/ddb-local';

describe.skipIf(!DDB_LOCAL_DIR)('event communication (DynamoDB Local)', () => {
  let d: Awaited<ReturnType<typeof startDynamoLocal>>;
  let store: GateFlowStore, regs: RegistrationStore, notes: NotificationStore;
  let h: ReturnType<typeof createNotificationHandlers>;
  let eventId: string;
  const mail: { to: string; subject: string }[] = [];
  const reports: unknown[] = [];
  const at = new Date('2026-03-14T09:00:00Z');
  const ORG = { kind: 'user', userId: 'org', roles: ['organizer'] };
  const ANA = { kind: 'user', userId: 'ana', roles: ['student'] };
  const BEN = { kind: 'user', userId: 'ben', roles: ['student'] };
  const EVE = { kind: 'user', userId: 'eve', roles: ['student'] }; // not registered
  const call = (op: string, principal: unknown, params: Record<string, string> = {}, body: unknown = {}, query: Record<string, unknown> = {}) =>
    h[op]!({ principal, params, body, query: { limit: 50, ...query } } as never) as Promise<any>;

  beforeAll(async () => {
    d = await startDynamoLocal();
    store = new GateFlowStore(d.doc, d.table); regs = new RegistrationStore(d.doc, d.table); notes = new NotificationStore(d.doc, d.table);
    const users = { lookup: async (sub: string) => ({ email: `${sub}@example.edu`, name: sub.toUpperCase() }) };
    const notifier = new Notifier({ store: notes, events: store, registrations: regs, users, mailer: { sendNotice: async (m) => { mail.push(m); } }, now: () => at });
    h = createNotificationHandlers({ store: notes, events: store, registrations: regs, users, notifier, admin: { createReport: async (r) => { reports.push(r); return r as never; } }, now: () => at });
    const e = await store.createEvent({ ownerSub: 'org', title: 'Hack Night', description: '', category: 'tech', venueName: null, capacity: 10 });
    eventId = e.eventId;
    await d.doc.send(new UpdateCommand({ TableName: d.table, Key: { PK: `EVENT#${eventId}`, SK: 'META' }, UpdateExpression: 'SET #s = :p', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':p': 'published' } }));
    for (const u of ['ana', 'ben']) await regs.register({ event: (await store.getEvent(eventId))!, userId: u, email: `${u}@example.edu`, name: u, at, ticket: { expiresAt: '2026-04-14T09:00:00.000Z' } });
  }, 60_000);
  afterAll(() => d?.stop());

  it('announcements fan out in-app and by email to registrants; pinned ones list first', async () => {
    const a1 = await call('notifications.createAnnouncement', ORG, { eventId }, { title: 'Doors at 6', body: 'Bring your ID.', notifyRegistrants: true });
    await call('notifications.createAnnouncement', ORG, { eventId }, { title: 'Pizza', body: 'Free pizza.', notifyRegistrants: false });
    await expect(call('notifications.createAnnouncement', ANA, { eventId }, { title: 'x', body: 'y', notifyRegistrants: false })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await call('notifications.pinAnnouncement', ORG, { announcementId: a1.id });
    expect((await call('notifications.listAnnouncements', null, { eventId })).items.map((a: { title: string }) => a.title)).toEqual(['Doors at 6', 'Pizza']);
    expect(mail.map((m) => m.to).sort()).toEqual(['ana@example.edu', 'ben@example.edu']);
    const inbox = (await call('notifications.list', ANA)).items;
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ category: 'announcement', readAt: null, eventId });
    await call('notifications.markRead', ANA, { notificationId: inbox[0].id });
    expect((await call('notifications.list', ANA, {}, {}, { unreadOnly: true })).items).toHaveLength(0);
    await expect(call('notifications.markRead', BEN, { notificationId: inbox[0].id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('respects a user turning announcement email off', async () => {
    mail.length = 0;
    const prefs = (await call('notifications.getPreferences', BEN)).preferences.map((p: { category: string; channel: string; enabled: boolean }) => (p.category === 'announcement' && p.channel === 'email' ? { ...p, enabled: false } : p));
    await call('notifications.putPreferences', BEN, {}, { preferences: prefs });
    await call('notifications.createAnnouncement', ORG, { eventId }, { title: 'Room change', body: 'Hall B.', notifyRegistrants: true });
    expect(mail.map((m) => m.to)).toEqual(['ana@example.edu']);
  });

  it('chat is for registrants and the organiser; muted users cannot post; hidden messages vanish for attendees', async () => {
    const m = await call('notifications.postMessage', ANA, { eventId }, { body: 'hello' });
    expect(m).toMatchObject({ displayName: 'ANA', status: 'visible' });
    await expect(call('notifications.postMessage', EVE, { eventId }, { body: 'hi' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await call('notifications.muteUser', ORG, { eventId }, { userId: 'ben', minutes: 10 });
    await expect(call('notifications.postMessage', BEN, { eventId }, { body: 'spam' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await call('notifications.reportMessage', BEN, { messageId: m.id }, { reason: 'rude' });
    expect(reports).toHaveLength(1);
    await call('notifications.hideMessage', ORG, { messageId: m.id });
    expect((await call('notifications.listMessages', BEN, { eventId })).items).toHaveLength(0);
    expect((await call('notifications.listMessages', ORG, { eventId })).items[0].status).toBe('hidden');
  });

  it('Q&A upvotes once per user and answers notify the asker; polls take one vote per user until closed', async () => {
    const q = await call('notifications.askQuestion', ANA, { eventId }, { body: 'Is there parking?' });
    await call('notifications.upvoteQuestion', BEN, { questionId: q.id });
    expect((await call('notifications.upvoteQuestion', BEN, { questionId: q.id })).upvotes).toBe(1);
    expect((await call('notifications.answerQuestion', ORG, { questionId: q.id }, { answer: 'Lot C.' })).answer).toBe('Lot C.');
    expect((await call('notifications.list', ANA)).items.some((n: { title: string }) => n.title.startsWith('Your question was answered'))).toBe(true);

    const p = await call('notifications.createPoll', ORG, { eventId }, { question: 'Best track?', options: ['AI', 'Web'] });
    const ai = p.options[0].id;
    expect((await call('notifications.vote', ANA, { pollId: p.id }, { optionId: ai })).options[0].votes).toBe(1);
    await expect(call('notifications.vote', ANA, { pollId: p.id }, { optionId: p.options[1].id })).rejects.toMatchObject({ code: 'CONFLICT' });
    await call('notifications.closePoll', ORG, { pollId: p.id });
    await expect(call('notifications.vote', BEN, { pollId: p.id }, { optionId: ai })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await call('notifications.listPolls', BEN, { eventId })).items[0]).toMatchObject({ status: 'closed', options: [{ votes: 1 }, { votes: 0 }] });
  });

  it('cancelling notifies registrants in-app and emails CSV-imported ticket holders', async () => {
    mail.length = 0;
    await store.addParticipant(eventId, { email: 'guest@example.edu', name: 'Guest', expiresAt: '2026-04-14T09:00:00.000Z' }); // CSV import path: no account
    const notifier = new Notifier({ store: notes, events: store, registrations: regs, users: { lookup: async (u) => ({ email: `${u}@example.edu`, name: u }) }, mailer: { sendNotice: async (m) => { mail.push(m); } }, now: () => at });
    await notifier.hook({ kind: 'event_cancelled', event: (await store.getEvent(eventId))!, reason: 'Storm' });
    expect((await call('notifications.list', ANA)).items).toContainEqual(expect.objectContaining({ category: 'event_update', title: 'Cancelled: Hack Night' }));
    expect(mail.filter((m) => m.subject === 'Cancelled: Hack Night').map((m) => m.to).sort()).toEqual(['ana@example.edu', 'ben@example.edu', 'guest@example.edu']);
  });
});
