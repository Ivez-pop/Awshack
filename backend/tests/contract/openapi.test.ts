import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GATE_FLOW_OPERATION_IDS } from '../../src/modules/gates/gate-flow';
import { ANALYTICS_OPERATION_IDS } from '../../src/modules/analytics';
import { REGISTRATION_OPERATION_IDS } from '../../src/modules/ticketing/registration-flow';
import { ADMIN_OPERATION_IDS } from '../../src/modules/administration/admin-flow';
import { EVENTS_OPERATION_IDS } from '../../src/modules/events/events-flow';
import { AUTH_OPERATION_IDS } from '../../src/modules/auth/auth-flow';
import { ORGANIZER_OPERATION_IDS } from '../../src/modules/organizers';
import { NOTIFICATIONS_OPERATION_IDS } from '../../src/modules/notifications/notifications-flow';
import { POSTER_OPERATION_IDS } from '../../src/modules/poster-ai/poster-flow';
import { ASSISTANT_OPERATION_IDS } from '../../src/modules/event-assistant/assistant-flow';
import { DDB_ANALYTICS_OPERATION_IDS } from '../../src/modules/analytics/ddb-flow';
import { generate } from '../../scripts/generate-openapi';

const dir = join(import.meta.dirname, '../../../docs/api/openapi');
const committed = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const { all, perModule } = generate();

describe('OpenAPI documents', () => {
  it('are in sync with route specs (run `npm run openapi` after changing routes)', () => {
    expect(committed('openapi.json')).toEqual(JSON.parse(JSON.stringify(all)));
    for (const { file, doc } of perModule) expect(committed(file), file).toEqual(JSON.parse(JSON.stringify(doc)));
  });
  it('produces one file per module', () => {
    expect(perModule).toHaveLength(11);
  });
  it('describes every operation with auth, responses and implementation status', () => {
    for (const [path, item] of Object.entries(all.paths)) {
      for (const [method, op] of Object.entries(item as Record<string, any>)) {
        const where = `${method} ${path}`;
        expect(op.operationId, where).toBeTruthy();
        expect(op.security, where).toBeDefined();
        expect(['implemented', 'specified'], where).toContain(op['x-implementation-status']);
        expect(Object.keys(op.responses), where).toEqual(expect.arrayContaining(['429', '500']));
        if (op.security.length) expect(op.responses['401'], where).toBeDefined();
        if (op['x-implementation-status'] === 'specified') expect(op.responses['501'], where).toBeDefined();
        for (const p of op.parameters.filter((x: any) => x.in === 'path')) expect(path).toContain(`{${p.name}}`);
      }
    }
  });
  it('marks exactly the platform, gate-flow, registration, admin, events, auth, organizer and analytics endpoints as implemented', () => {
    const implemented = Object.values(all.paths).flatMap((i) => Object.values(i as Record<string, any>)).filter((o) => o['x-implementation-status'] === 'implemented').map((o) => o.operationId);
    expect(implemented.sort()).toEqual([...new Set([...GATE_FLOW_OPERATION_IDS, ...REGISTRATION_OPERATION_IDS, ...ADMIN_OPERATION_IDS, ...ANALYTICS_OPERATION_IDS, ...EVENTS_OPERATION_IDS, ...AUTH_OPERATION_IDS, ...ORGANIZER_OPERATION_IDS, ...NOTIFICATIONS_OPERATION_IDS, ...POSTER_OPERATION_IDS, ...ASSISTANT_OPERATION_IDS, ...DDB_ANALYTICS_OPERATION_IDS, 'platform.health', 'platform.ready'])].sort());
  });
  it('uses a schema reference-free, valid OpenAPI 3.1 skeleton', () => {
    expect(all.openapi).toBe('3.1.0');
    expect(JSON.stringify(all)).not.toContain('"$schema"');
  });
});
