import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    exclude: ['**/node_modules/**', '**/dist/**'],
    include: ['src/test/**/*.test.ts'],
    // Some tests play whole bot games: 7 seconds on GitHub's machines, over
    // Vitest's limit of 5. A test that hangs still fails.
    testTimeout: 60_000,
  },
})
