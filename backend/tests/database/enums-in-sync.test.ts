import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as t from '../../src/shared/types';

// Every value set in packages/types must appear in the SQL CHECK constraint that stores it (and vice versa).
// Later migrations may replace a CHECK (ALTER TABLE ... ADD CONSTRAINT), so all migration files are searched.
const dir = join(import.meta.dirname, '../../../infrastructure/database/migrations');
const sql = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');

const checkSets = (column: string): string[][] =>
  [...sql.matchAll(new RegExp(`(?:${column}\\s+(?:text|citext)[^,]*?|CONSTRAINT \\w+ )CHECK \\(${column} IN \\(([^)]*)\\)\\)`, 'g'))]
    .map((m) => [...m[1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!));

const cases: [string, string, readonly string[]][] = [
  ['role', 'role', t.ROLES], ['status', 'users.status', t.USER_STATUSES], ['verification_status', 'organizers', t.ORGANIZER_VERIFICATION_STATUSES],
  ['member_role', 'organizer_members', t.ORGANIZER_MEMBER_ROLES], ['content_type', 'event_posters', t.POSTER_CONTENT_TYPES],
  ['kind', 'event_posters.kind', t.POSTER_KINDS], ['field_name', 'poster_extraction_fields', t.EXTRACTION_FIELDS],
  ['review_status', 'poster_extraction_fields', t.FIELD_REVIEW_STATUSES], ['direction', 'scan direction', t.SCAN_DIRECTIONS],
  ['method', 'scan method', t.SCAN_METHODS], ['result', 'scan result', t.SCAN_RESULTS], ['source_kind', 'knowledge', t.KNOWLEDGE_SOURCE_KINDS],
  ['target_type', 'reports', t.REPORT_TARGET_TYPES], ['category', 'audit', t.AUDIT_CATEGORIES],
];

describe('SQL CHECK constraints mirror shared/types', () => {
  it.each(cases)('%s (%s)', (column, _label, values) => {
    const sets = checkSets(column).map((s) => [...s].sort().join());
    expect(sets, `no CHECK on ${column} matches [${values.join(', ')}]`).toContain([...values].sort().join());
  });
  it('event, registration, ticket, gate, conflict and notification vocabularies appear in SQL', () => {
    for (const v of [...t.EVENT_STATUSES, ...t.REGISTRATION_STATUSES, ...t.TICKET_STATUSES, ...t.GATE_STATUSES, ...t.CONFLICT_KINDS, ...t.NOTIFICATION_CATEGORIES, ...t.EXPORT_TYPES]) {
      expect(sql, v).toContain(`'${v}'`);
    }
  });
});
