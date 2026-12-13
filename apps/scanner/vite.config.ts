import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: { port: 5174 },
  // WebCrypto Ed25519 is available in Node, so the node environment is enough for these tests.
  test: { name: 'scanner', environment: 'node', include: ['test/**/*.test.ts'] },
});
