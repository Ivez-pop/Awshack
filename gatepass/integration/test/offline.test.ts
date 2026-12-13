import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newEvent, newPhone, startServer } from './harness';
import type { Server } from './harness';

// Offline door flow against the real API: scan with no network, repeat on the same phone, reconnect, sync, check headcount.
describe('offline scanning end to end', () => {
  let s: Server;
  beforeAll(async () => { s = await startServer(); }, 30_000);
  afterAll(async () => { await s.stop(); });

  it('offline scan, same-device duplicate, reconnect, sync: headcount counts the person once and no conflict is opened', async () => {
    const { web, event, gates, tokens } = await newEvent(s, ['a@example.edu']);
    const phone = await newPhone(s, web, event.id, gates[0]!.id);
    phone.net.mode = 'down';

    const first = await phone.engine.scan(tokens['a@example.edu']!, 'entry');
    const again = await phone.engine.scan(tokens['a@example.edu']!, 'entry');
    expect(first).toMatchObject({ result: 'accepted', source: 'local', queued: true });
    expect(again).toMatchObject({ result: 'duplicate', source: 'local', queued: true });
    expect(await phone.queue.count()).toBe(2);
    expect((await web.headcount(event.id)).inside).toBe(0); // the server has not heard of either yet

    phone.net.mode = 'up';
    const report = await phone.engine.sync();
    expect(report).toMatchObject({ sent: 2, dropped: 0, offline: false, disagreements: [] });
    expect(await phone.queue.count()).toBe(0);
    expect(await web.headcount(event.id)).toMatchObject({ inside: 1, totalEntries: 1 });

    const rec1 = (await s.memory.getScan(event.id, 'scanId' in first ? first.scanId : ''))!;
    const rec2 = (await s.memory.getScan(event.id, 'scanId' in again ? again.scanId : ''))!;
    expect(rec1.result).toBe('accepted');
    expect(rec2).toMatchObject({ result: 'duplicate', duplicateOfScanId: rec1.scanId });
    expect(rec2.conflictId).toBeUndefined(); // the phone already knew it was a repeat: nothing for an organiser to review
  });

  it('response lost after the server admitted the scan: the offline fallback reuses the scan id, so sync neither double counts nor conflicts', async () => {
    const { web, event, gates, tokens } = await newEvent(s, ['b@example.edu']);
    const phone = await newPhone(s, web, event.id, gates[0]!.id);
    phone.net.mode = 'lose-response';
    const r = await phone.engine.scan(tokens['b@example.edu']!, 'entry');
    expect(r).toMatchObject({ result: 'accepted', source: 'local', queued: true });
    expect((await web.headcount(event.id)).inside).toBe(1); // the server did admit it

    phone.net.mode = 'up';
    expect(await phone.engine.sync()).toMatchObject({ sent: 1, disagreements: [] });
    expect(await web.headcount(event.id)).toMatchObject({ inside: 1, totalEntries: 1 });
    expect((await s.memory.getScan(event.id, 'scanId' in r ? r.scanId : ''))?.conflictId).toBeUndefined();
  });

  it('a hung connection times out and falls back to the local decision instead of freezing', async () => {
    const { web, event, gates, tokens } = await newEvent(s, ['c@example.edu']);
    const phone = await newPhone(s, web, event.id, gates[0]!.id, { scanMs: 60, syncMs: 500, readMs: 500 });
    phone.net.mode = 'hang';
    const t0 = Date.now();
    const r = await phone.engine.scan(tokens['c@example.edu']!, 'entry');
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r).toMatchObject({ result: 'accepted', source: 'local', queued: true });
    phone.net.mode = 'up';
    expect(await phone.engine.sync()).toMatchObject({ sent: 1 });
    expect((await web.headcount(event.id)).inside).toBe(1);
  });

  it('double entry through two gates while one phone was offline: the server keeps one admission, reports the disagreement and opens a conflict', async () => {
    const { web, event, gates, tokens } = await newEvent(s, ['d@example.edu']);
    const online = await newPhone(s, web, event.id, gates[1]!.id);
    const offline = await newPhone(s, web, event.id, gates[0]!.id);
    offline.net.mode = 'down';
    expect(await online.engine.scan(tokens['d@example.edu']!, 'entry')).toMatchObject({ result: 'accepted', source: 'server' });
    const local = await offline.engine.scan(tokens['d@example.edu']!, 'entry'); // this phone could not know
    expect(local).toMatchObject({ result: 'accepted', source: 'local' });

    offline.net.mode = 'up';
    const report = await offline.engine.sync();
    expect(report.disagreements).toEqual([{ scanId: 'scanId' in local ? local.scanId : '', local: 'accepted', server: 'duplicate' }]);
    expect(await web.headcount(event.id)).toMatchObject({ inside: 1, totalEntries: 1 });
    expect((await s.memory.getScan(event.id, 'scanId' in local ? local.scanId : ''))?.conflictId).toBeTruthy();
  });

  it('overlapping syncs share one upload', async () => {
    const { web, event, gates, tokens } = await newEvent(s, ['e@example.edu', 'f@example.edu']);
    const phone = await newPhone(s, web, event.id, gates[0]!.id);
    phone.net.mode = 'down';
    await phone.engine.scan(tokens['e@example.edu']!, 'entry');
    await phone.engine.scan(tokens['f@example.edu']!, 'entry');
    phone.net.mode = 'up';
    phone.net.calls.length = 0;
    const [a, b] = await Promise.all([phone.engine.sync(), phone.engine.sync()]);
    expect(a).toBe(b);
    expect(phone.net.calls.filter((c) => c === 'POST /v1/scans/sync')).toHaveLength(1);
    expect((await web.headcount(event.id)).inside).toBe(2);
  });
});
