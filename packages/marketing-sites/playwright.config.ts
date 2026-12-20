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
        'pnpm --filter @docket/athena-site build && node packages/marketing-sites/scripts/serve-dist.ts athena 4173',
      cwd: root,
      url: 'http://127.0.0.1:4173/',
      reuseExistingServer: false,
    },
    {
      command:
        'pnpm --filter @docket/docket-site build && node packages/marketing-sites/scripts/serve-dist.ts docket 4174',
      cwd: root,
      url: 'http://127.0.0.1:4174/',
      reuseExistingServer: false,
    },
  ],
});
