import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
export default defineConfig({
  testDir: './e2e',
  workers: 2,
  timeout: 30_000,
  reporter: 'list',
  use: { browserName: 'chromium', screenshot: 'only-on-failure' },
  outputDir: '../../.scratch/marketing-sites/test-results',
  webServer: [
    {
      command:
        'pnpm --filter @docket/athena-site build && pnpm --filter @docket/athena-site preview',
      cwd: root,
      url: 'http://localhost:4173/',
      reuseExistingServer: false,
    },
    {
      command:
        'pnpm --filter @docket/docket-site build && pnpm --filter @docket/docket-site preview',
      cwd: root,
      url: 'http://localhost:4174/',
      reuseExistingServer: false,
    },
  ],
});
