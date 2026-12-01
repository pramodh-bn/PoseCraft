import { defineConfig } from 'vitest/config';

// Minimal typing so the config type-checks without @types/node.
declare const process: { env: Record<string, string | undefined> };

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  test: {
    passWithNoTests: true,
    include: ['test/**/*.test.ts'],
  },
});
