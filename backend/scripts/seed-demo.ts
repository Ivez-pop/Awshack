/**
 * Demo data for a deployed stack (made-up sample data only): one published event with schedule, ticket types, two gates,
 * an announcement and an approved FAQ, owned by an existing organiser.
 *
 *   DDB_TABLE_NAME=<table> AWS_REGION=<region> DEMO_ORGANIZER_SUB=<cognito sub> npx tsx scripts/seed-demo.ts
 *
 * The organiser signs up in the web app first; an admin grants them the organizer role (Admin > Roles).
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { GateFlowStore } from '../src/shared/aws/store';
import { NotificationStore } from '../src/shared/aws/notifications';
import { AiStore } from '../src/shared/aws/ai-store';

const { DDB_TABLE_NAME: table, AWS_REGION: region, DEMO_ORGANIZER_SUB: owner } = process.env;
if (!table || !region || !owner) {
  console.error('Set DDB_TABLE_NAME, AWS_REGION and DEMO_ORGANIZER_SUB.');
  process.exit(1);
}
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } });
const store = new GateFlowStore(doc, table), notes = new NotificationStore(doc, table), ai = new AiStore(doc, table);

const day = (offsetDays: number, hh: number, mm = 0) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offsetDays); d.setUTCHours(hh, mm, 0, 0); return d.toISOString(); };
const now = new Date().toISOString();

const e = await store.createEvent({
  ownerSub: owner, title: 'Demo Hack Night 2026', category: 'tech', venueName: 'Main Auditorium', capacity: 120,
  description: 'An overnight build sprint for student teams. Mentors, food and prizes. (Sample data for the demo.)',
  registrationOpensAt: day(-1, 0), registrationClosesAt: day(6, 18),
});
await store.updateEvent(e.eventId, {
  venueAddress: 'Block A, North Campus',
  schedule: [
    { title: 'Check-in', startsAt: day(7, 12), endsAt: day(7, 13), venue: 'Gate 1' },
    { title: 'Kickoff and team formation', startsAt: day(7, 13), endsAt: day(7, 14) },
    { title: 'Final demos', startsAt: day(8, 4), endsAt: day(8, 6) },
  ],
  startsAt: day(7, 12), endsAt: day(8, 6),
  ticketTypes: [
    { id: crypto.randomUUID(), name: 'Participant', capacity: 100, priceMinor: 0 },
    { id: crypto.randomUUID(), name: 'Mentor', capacity: 20, priceMinor: 0, eligibility: { yearsOfStudy: [3, 4] } },
  ],
});
// published directly: the seed stands in for the admin approval a real event goes through
await doc.send(new UpdateCommand({ TableName: table, Key: { PK: `EVENT#${e.eventId}`, SK: 'META' }, UpdateExpression: 'SET #s = :p', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':p': 'published' } }));
const gates = [await store.createGate(e.eventId, { name: 'Gate 1 (North)', capacity: 80 }), await store.createGate(e.eventId, { name: 'Gate 2 (South)', capacity: 60 })];
await notes.createAnnouncement({ eventId: e.eventId, title: 'Bring your college ID', body: 'Volunteers check IDs at the gate along with your QR ticket.', createdAt: now, createdBy: owner });
await ai.createFaq({ eventId: e.eventId, question: 'Is food provided?', answer: 'Yes: dinner, midnight snacks and breakfast are included.', status: 'approved', createdAt: now });

console.log(JSON.stringify({ eventId: e.eventId, gates: gates.map((g) => ({ id: g.gateId, name: g.name })) }, null, 2));
