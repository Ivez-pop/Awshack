import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // 5173/5174 are the web app and scanner
  server: { port: 5180 },
});
