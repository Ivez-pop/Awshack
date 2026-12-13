import { describe, it } from 'vitest';

// Behaviours that are specified in docs/ but not implemented. `todo` entries are reported as pending, never as passing.
// Replace each with a real test when its module is implemented (see docs/development/IMPLEMENTATION_ROADMAP.md).

describe('authentication (module 01)', () => {
  it.todo('rejects login for suspended users and revokes their sessions');
  it.todo('refuses registration with a non-college email domain');
  it.todo('grants and revokes roles with an audit entry');
});

describe('authorization and ownership', () => {
  it.todo('organizer of club A cannot edit, publish or cancel club B\'s event');
  it.todo('volunteer can scan only at gates they are assigned to');
});

describe('registration capacity (module 05)', () => {
  it.todo('100 concurrent registrations for 10 seats confirm exactly 10 and waitlist the rest (real PostgreSQL, multiple connections)');
  it.todo('cancelling a confirmed registration promotes the first waitlisted registration atomically');
});

describe('duplicate scanning and offline synchronisation (module 06)', () => {
  it.todo('two separate offline DEVICES admitting the same ticket produce an offline_double_entry conflict after both sync (single-device ordering is covered in apps/api/test/gate-flow.test.ts)');
  it.todo('revoked ticket scanned offline before revocation sync is flagged during sync');
});

describe('OCR extraction pipeline (module 04)', () => {
  it.todo('Textract adapter returns lines with confidences for JPEG, PNG and multi-page PDF fixtures');
  it.todo('unconfirmed extraction fields never change the event or the knowledge base');
});

describe('event assistant isolation (module 08)', () => {
  it.todo('a question asked in event A never retrieves passages of event B (vector store integration)');
  it.todo('unknown questions are forwarded to the organizer instead of answered');
});
