import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = resolve(process.cwd(), 'src');
const PUBLIC_COPY_FILES = [
  'app/(marketing)/page.tsx',
  'app/(marketing)/problems/page.tsx',
  'app/(marketing)/problems/[code]/page.tsx',
  'app/(auth)/sign-in/sign-in-client.tsx',
  'app/(auth)/sign-up/sign-up-client.tsx',
  'app/(auth)/recover/page.tsx',
  'app/(auth)/oauth/authorize/page.tsx',
  'app/onboarding/page.tsx',
  'app/(app)/billing/return/page.tsx',
  'components/settings/billing-settings.tsx',
  'components/settings/connected-apps-tab.tsx',
  'components/settings/mcp-clients.ts',
  'components/onboarding/onboarding-copy.ts',
  'components/onboarding/step-connect.tsx',
  'components/onboarding/step-intent.tsx',
  'components/onboarding/step-passkey.tsx',
] as const;

/** Remove source comments so the gate covers interface copy rather than engineering notes. */
function interfaceSource(relativePath: string): string {
  return readFileSync(resolve(SRC, relativePath), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

const publicCopy = PUBLIC_COPY_FILES.map(interfaceSource).join('\n');
const offlineCopy = readFileSync(resolve(process.cwd(), 'public/offline.html'), 'utf8');

describe('public copy gate', () => {
  it.each([
    'command center',
    'calm home',
    'launchpad',
    'mission-driven',
    'nothing slips through the cracks',
    'You’re already signed in.',
    "You're already signed in.",
    'Pick up where you left off.',
    'Priority Support',
    'nonprofit pricing',
    'pricing tier',
    'plan tier',
    'Approved AI clients',
    'approved MCP clients',
    'allowed MCP clients',
    'supported MCP clients',
    'the hypertext studio',
  ])('does not contain the generated-copy phrase %s', (phrase) => {
    expect(`${publicCopy}\n${offlineCopy}`.toLowerCase()).not.toContain(phrase.toLowerCase());
  });

  it('does not restore the removed personal welcome step', () => {
    expect(publicCopy).not.toContain('personal-welcome');
    expect(publicCopy).not.toContain('Create your space');
  });
});
