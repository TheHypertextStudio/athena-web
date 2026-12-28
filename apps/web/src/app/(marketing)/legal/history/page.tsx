import { redirectToMarketingSite } from '@/lib/marketing-redirect';

/** Read the marketing site address on each request, because it is set per deployment. */
export const dynamic = 'force-dynamic';

/** Redirect app-origin `/legal/history` requests to the canonical marketing site policy history. */
export default function LegalHistoryRedirectPage(): never {
  redirectToMarketingSite('/legal/history/');
}
