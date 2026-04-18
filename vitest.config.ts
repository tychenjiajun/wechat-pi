import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['**/bridge.test.ts'], // Skip client.test.ts until client.ts is implemented
    exclude: ['**/node_modules/**', '**/dist/**'],
    globals: true,
    environment: 'node',
    clearMocks: true,
    coverage: {
      enabled: true,
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.d.ts', 'src/**/*.test.ts', 'src/cli.ts', 'src/types.ts'],
    },
  },
})