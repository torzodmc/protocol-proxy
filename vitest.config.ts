import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/e2e/**'],
    environment: 'node',
    // minecraft-data cold loads the version registry in a few seconds; CI
    // runners are slower than the machine this was written on.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      exclude: ['dist/**', 'test/**', 'src/cli/**', 'src/cli.ts'],
    },
  },
});
