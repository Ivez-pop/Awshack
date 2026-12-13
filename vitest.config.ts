import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      './apps/web',
      './apps/scanner',
      {
        test: {
          name: 'node',
          environment: 'node',
          include: [
            'packages/*/test/**/*.test.ts',
            'services/*/test/**/*.test.ts',
            'apps/api/test/**/*.test.ts',
            'tests/**/*.test.ts',
          ],
        },
      },
    ],
  },
});
