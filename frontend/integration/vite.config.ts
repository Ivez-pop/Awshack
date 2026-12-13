import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Runs the real web and scanner client code against the real Fastify app from ../backend (in-memory store).
export default defineConfig({
  resolve: { alias: { '@contracts': fileURLToPath(new URL('../../backend/src', import.meta.url)) }, dedupe: ['zod'] },
  test: { name: 'integration', environment: 'node', include: ['test/**/*.test.ts'] },
});
