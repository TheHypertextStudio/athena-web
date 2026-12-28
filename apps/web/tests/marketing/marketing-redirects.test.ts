import { afterEach, describe, expect, it, vi } from 'vitest';

import AboutRedirectPage from '@/app/(marketing)/about/page';
import HistoricalPrivacyRedirectPage from '@/app/(marketing)/legal/history/privacy-2026-09-08/page';
import HistoricalTermsRedirectPage from '@/app/(marketing)/legal/history/terms-2026-08-28/page';
import LegalHistoryRedirectPage from '@/app/(marketing)/legal/history/page';
import PricingRedirectPage from '@/app/(marketing)/pricing/page';
import PrivacyRedirectPage from '@/app/(marketing)/privacy/page';
import TermsRedirectPage from '@/app/(marketing)/terms/page';

const REDIRECT_CASES = [
  { name: 'pricing', render: PricingRedirectPage, target: '/pricing/' },
  { name: 'about', render: AboutRedirectPage, target: '/about/' },
  { name: 'privacy', render: PrivacyRedirectPage, target: '/privacy/' },
  { name: 'terms', render: TermsRedirectPage, target: '/terms/' },
  { name: 'legal history', render: LegalHistoryRedirectPage, target: '/legal/history/' },
  {
    name: 'archived terms',
    render: HistoricalTermsRedirectPage,
    target: '/legal/history/terms-2026-08-28/',
  },
  {
    name: 'archived privacy',
    render: HistoricalPrivacyRedirectPage,
    target: '/legal/history/privacy-2026-09-08/',
  },
] as const;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('app-origin marketing and legal redirects', () => {
  it.each(REDIRECT_CASES)(
    'sends $name to the canonical trailing-slash marketing site path',
    ({ render, target }) => {
      vi.stubEnv('MARKETING_SITE_URL', 'https://marketing.example.com/');

      expect(() => render()).toThrow(
        expect.objectContaining({
          digest: expect.stringContaining(`;https://marketing.example.com${target};`) as string,
        }),
      );
    },
  );

  it.each(REDIRECT_CASES)(
    'falls back to / for $name when MARKETING_SITE_URL is unset',
    ({ render }) => {
      vi.stubEnv('MARKETING_SITE_URL', '');

      expect(() => render()).toThrow(
        expect.objectContaining({
          digest: expect.stringContaining(';/;') as string,
        }),
      );
    },
  );
});
