import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/** Run protocol, cryptographic authentication and R2 tests inside workerd. */
export default defineConfig({
  plugins: [
    cloudflareTest({
      config: './cloudflare.config.ts',
    }),
  ],
  test: {
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'istanbul',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.ts'],
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  },
});
