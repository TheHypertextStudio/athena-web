import { redirectToMarketingSite } from '@/lib/marketing-redirect';

/** Read the marketing site address on each request, because it is set per deployment. */
export const dynamic = 'force-dynamic';

/** Redirect archived privacy requests to the canonical marketing site policy archive. */
export default function HistoricalPrivacyRedirectPage(): never {
  redirectToMarketingSite('/legal/history/privacy-2026-09-08/');
}
