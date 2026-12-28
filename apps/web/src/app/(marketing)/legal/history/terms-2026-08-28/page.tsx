import { redirectToMarketingSite } from '@/lib/marketing-redirect';

/** Read the marketing site address on each request, because it is set per deployment. */
export const dynamic = 'force-dynamic';

/** Redirect archived terms requests to the canonical marketing site policy archive. */
export default function HistoricalTermsRedirectPage(): never {
  redirectToMarketingSite('/legal/history/terms-2026-08-28/');
}
