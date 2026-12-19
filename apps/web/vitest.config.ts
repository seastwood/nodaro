import { defineConfig } from 'vitest/config'

/**
 * Unit tests for the web app (npm test -w @nodaro/web): src/**\/*.test.ts(x),
 * in a jsdom browser. Kept apart from vite.config.ts, whose plugins are for the build.
 */
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
  },
})
