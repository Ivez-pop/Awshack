import { describe, expect, it } from 'vitest';
import * as gates from '../../../src/modules/gates/schemas';
import { gatesModule } from '../../../src/modules/gates/routes';

const scan = {
  scanId: '3f1c2b4e-7f0a-4a52-9d57-6a0a9f1e2c11',
  qrToken: 'a'.repeat(30),
  direction: 'entry',
  method: 'qr_offline',
  scannedAt: '2026-03-14T09:00:00Z',
};

describe('gate contracts', () => {
  it('scans need a client-generated UUID so retries are idempotent', () => {
    expect(gates.ScanSubmission.safeParse(scan).success).toBe(true);
    expect(gates.ScanSubmission.safeParse({ ...scan, scanId: 'not-a-uuid' }).success).toBe(false);
  });
  it('rejects empty and oversized sync batches', () => {
    expect(gates.SyncScansBody.safeParse({ scans: [] }).success).toBe(false);
    expect(gates.SyncScansBody.safeParse({ scans: Array(501).fill(scan) }).success).toBe(false);
  });
  it('manual attendance demands a reason', () => {
    expect(gates.ManualAttendanceBody.safeParse({ registrationId: scan.scanId, direction: 'entry', reason: '' }).success).toBe(false);
  });
  it('scan submission endpoints accept device credentials only', () => {
    const ops = Object.fromEntries(gatesModule.routes.map((r) => [r.operationId, r.auth]));
    expect(ops['gates.submitScan']).toBe('device');
    expect(ops['gates.syncScans']).toBe('device');
  });
});
