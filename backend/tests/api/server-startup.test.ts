import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const run = promisify(execFile);
const tsx = join(import.meta.dirname, '../../node_modules/.bin/tsx');
const entry = join(import.meta.dirname, '../../src/server.ts');

// Environment is built from scratch so a developer's shell or .env cannot change the result.
const start = (env: Record<string, string>) =>
  run(tsx, [entry], { env: { PATH: process.env.PATH ?? '', ...env }, timeout: 30_000 }).then(
    () => ({ code: 0, stderr: '' }),
    (e: { code?: number; stderr?: string }) => ({ code: e.code ?? -1, stderr: e.stderr ?? '' }),
  );

describe('server startup errors', () => {
  it('exits 1 with one readable line when configuration is invalid', async () => {
    const r = await start({});
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('Failed to start server: Invalid configuration:');
    expect(r.stderr).toContain('COLLEGE_EMAIL_DOMAINS');
    expect(r.stderr).not.toMatch(/\n\s+at /); // no stack trace
  });
});
