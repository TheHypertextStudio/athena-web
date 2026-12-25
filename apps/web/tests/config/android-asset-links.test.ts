import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { securityHeaders } from '../../src/lib/response-security';
import { workerHostRedirect } from '../../worker-gateway';
import type { WorkerRuntimeConfig } from '../../worker-runtime-config';

describe('Android Digital Asset Links', () => {
  it('publishes Docket and Curfew Android package targets with scoped relations', () => {
    const path = resolve(process.cwd(), 'public/.well-known/assetlinks.json');
    const association = JSON.parse(readFileSync(path, 'utf8')) as unknown;

    // Older builds installed as studio.hypertext.docket; Play builds use studio.hypertext.apps.docket.
    // Curfew only receives verified App Link OAuth callbacks, never shared login credentials.
    expect(association).toEqual([
      {
        relation: [
          'delegate_permission/common.handle_all_urls',
          'delegate_permission/common.get_login_creds',
        ],
        target: {
          namespace: 'android_app',
          package_name: 'studio.hypertext.docket',
          sha256_cert_fingerprints: [
            'DF:32:69:D4:DC:C9:C4:FE:72:FE:61:62:A0:F4:E9:EE:5F:04:14:47:DC:B3:8E:F6:A9:25:76:FC:38:90:DB:C7',
          ],
        },
      },
      {
        relation: [
          'delegate_permission/common.handle_all_urls',
          'delegate_permission/common.get_login_creds',
        ],
        target: {
          namespace: 'android_app',
          package_name: 'studio.hypertext.apps.docket',
          sha256_cert_fingerprints: [
            '41:C9:99:79:4E:86:1D:CB:A6:9B:C6:22:7F:C8:C9:A3:88:E5:45:C2:2D:AF:3A:7B:70:4E:33:A0:A9:6C:55:42',
            '55:4F:17:32:0E:B8:53:29:B3:13:BC:F6:39:8C:EB:AF:C2:65:58:CD:8F:1F:3B:01:0A:46:45:D0:35:18:2D:B0',
            'DF:32:69:D4:DC:C9:C4:FE:72:FE:61:62:A0:F4:E9:EE:5F:04:14:47:DC:B3:8E:F6:A9:25:76:FC:38:90:DB:C7',
          ],
        },
      },
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'studio.hypertext.curfew',
          sha256_cert_fingerprints: [
            '0C:6E:4B:00:DF:75:D9:95:4B:AF:76:DA:E6:E5:80:83:82:DA:D2:E6:57:F4:01:25:2C:90:5E:C7:52:52:E0:D3',
          ],
        },
      },
    ]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('serves assetlinks.json as JSON without CORP or legacy-host redirects', async () => {
    vi.stubEnv('API_URL', 'https://api.clearthedocket.com');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://clearthedocket.com');
    const { default: nextConfig } = await import('../../next.config');
    const headerRules = (await nextConfig.headers?.()) ?? [];
    const assetLinksRule = headerRules.find(
      (rule) => rule.source === '/.well-known/assetlinks.json',
    );
    expect(assetLinksRule?.headers).toContainEqual({
      key: 'Content-Type',
      value: 'application/json',
    });

    expect(
      securityHeaders.some((header) => header.key.toLowerCase() === 'cross-origin-resource-policy'),
    ).toBe(false);

    const config: WorkerRuntimeConfig = {
      appHostname: 'clearthedocket.com',
      appOrigin: 'https://clearthedocket.com',
      apiOrigin: 'https://api.clearthedocket.com',
      briefHostname: 'briefs.clearthedocket.com',
      recoveryHostname: 'recover.clearthedocket.com',
      legacyRpHostname: 'hypertext.studio',
      local: false,
    };
    expect(
      workerHostRedirect(new URL('https://clearthedocket.com/.well-known/assetlinks.json'), config),
    ).toBeUndefined();
    expect(
      workerHostRedirect(new URL('https://hypertext.studio/.well-known/assetlinks.json'), config),
    ).toBeUndefined();
  });
});
