import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // Contract schemas are the backend's own source files (one definition, no copy that can drift).
  resolve: { alias: { '@contracts': fileURLToPath(new URL('../../backend/src', import.meta.url)) }, dedupe: ['zod'] },
  server: { port: 5173 },
  test: { name: 'web', environment: 'jsdom', include: ['test/**/*.test.{ts,tsx}'] },
});
