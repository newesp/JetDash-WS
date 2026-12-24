import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@jetdash/protocol': resolve(import.meta.dirname, 'packages/protocol/src/index.ts'),
      '@jetdash/game-core': resolve(import.meta.dirname, 'packages/game-core/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/server/test/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['packages/*/src/**/*.ts', 'apps/server/src/**/*.ts'],
      exclude: ['**/index.ts', '**/types.ts'],
    },
  },
});
